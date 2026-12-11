const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openDatabase } = require('./sqliteAdapter');
const { hashUsername, encryptText, decryptText } = require('../security/encryption');
const { callFastLlm, parseJsonSafely } = require('./llmHelper');

/**
 * Legacy Memory (#6): Per-User Encrypted SQLite Temporal Knowledge Graph
 * Stores entities (people, projects, tech, architectural decisions, preferences, lessons learned),
 * directed relations, and temporal validity intervals (valid_from / valid_to) so LAF evolves
 * across sessions and years without losing historical rationale.
 */

const DATA_DIR = path.join(__dirname, '../../data/users');
const dbPool = new Map();

const VALID_KINDS = new Set([
  'person', 'project', 'tech', 'decision', 'preference', 'lesson', 'constraint', 'goal'
]);

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {}
}

function getGraphDbPath(username) {
  ensureDataDir();
  const userHash = hashUsername(username);
  return path.join(DATA_DIR, `graph_${userHash}.db`);
}

async function openUserGraphDb(username) {
  const userKey = hashUsername(username);
  if (dbPool.has(userKey)) {
    return dbPool.get(userKey);
  }

  const dbPath = getGraphDbPath(username);
  const db = await openDatabase(dbPath);

  await db.run(`PRAGMA journal_mode = WAL;`);
  await db.run(`
    CREATE TABLE IF NOT EXISTS kg_nodes (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      encrypted_summary TEXT NOT NULL,
      confidence REAL DEFAULT 0.85,
      valid_from TEXT NOT NULL,
      valid_to TEXT,
      source_conv_id TEXT,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(`
    CREATE TABLE IF NOT EXISTS kg_edges (
      id TEXT PRIMARY KEY,
      from_id TEXT NOT NULL,
      relation TEXT NOT NULL,
      to_id TEXT NOT NULL,
      encrypted_rationale TEXT,
      weight REAL DEFAULT 1.0,
      valid_from TEXT NOT NULL,
      valid_to TEXT,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(`
    CREATE TABLE IF NOT EXISTS kg_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_kg_nodes_label ON kg_nodes(label);`);
  await db.run(`CREATE INDEX IF NOT EXISTS idx_kg_edges_from ON kg_edges(from_id);`);

  dbPool.set(userKey, db);
  return db;
}

function normalizeNodeId(kind, label) {
  const slug = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .substring(0, 48);
  const digest = crypto.createHash('sha1').update(`${kind}:${label}`.toLowerCase()).digest('hex').substring(0, 8);
  return `${kind}_${slug || 'node'}_${digest}`;
}

async function upsertKnowledgeBatch(username, { nodes = [], edges = [], sourceConvId = null } = {}) {
  if (!username) return { nodesSaved: 0, edgesSaved: 0 };
  const db = await openUserGraphDb(username);
  const now = new Date().toISOString();
  const idMap = new Map();
  let nodesSaved = 0;
  let edgesSaved = 0;

  for (const node of nodes) {
    if (!node || !node.label) continue;
    const kind = VALID_KINDS.has(String(node.kind || '').toLowerCase())
      ? String(node.kind).toLowerCase()
      : 'tech';
    const label = String(node.label).trim().substring(0, 120);
    if (label.length < 2) continue;

    const id = node.id || normalizeNodeId(kind, label);
    idMap.set(label.toLowerCase(), id);

    const summary = String(node.summary || label).trim().substring(0, 1000);
    const confidence = Math.min(1, Math.max(0.1, Number(node.confidence ?? 0.85)));
    const encryptedSummary = encryptText(summary, username);

    // If this supersedes an older decision with the same kind+label prefix or explicit supersedes field, close valid_to on old record
    if (node.supersedes) {
      await db.run(
        `UPDATE kg_nodes SET valid_to = ?, updated_at = ? WHERE LOWER(label) = LOWER(?) AND valid_to IS NULL`,
        [now, now, String(node.supersedes).trim()]
      );
    }

    const existing = await db.get(`SELECT id, valid_from FROM kg_nodes WHERE id = ?`, [id]);
    if (existing) {
      await db.run(
        `UPDATE kg_nodes SET encrypted_summary = ?, confidence = ?, valid_to = NULL, source_conv_id = COALESCE(?, source_conv_id), updated_at = ? WHERE id = ?`,
        [encryptedSummary, confidence, sourceConvId, now, id]
      );
    } else {
      await db.run(
        `INSERT INTO kg_nodes (id, kind, label, encrypted_summary, confidence, valid_from, valid_to, source_conv_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [id, kind, label, encryptedSummary, confidence, now, sourceConvId, now]
      );
    }
    nodesSaved++;
  }

  for (const edge of edges) {
    if (!edge || !edge.from || !edge.to || !edge.relation) continue;
    const fromId = idMap.get(String(edge.from).toLowerCase()) || normalizeNodeId('project', edge.from);
    const toId = idMap.get(String(edge.to).toLowerCase()) || normalizeNodeId('tech', edge.to);
    const relation = String(edge.relation).trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').substring(0, 48);
    if (!relation) continue;

    const edgeId = crypto.createHash('sha1').update(`${fromId}|${relation}|${toId}`).digest('hex').substring(0, 20);
    const rationale = String(edge.rationale || '').trim().substring(0, 600);
    const encryptedRationale = rationale ? encryptText(rationale, username) : '';
    const weight = Math.min(5, Math.max(0.1, Number(edge.weight ?? 1.0)));

    await db.run(
      `INSERT INTO kg_edges (id, from_id, relation, to_id, encrypted_rationale, weight, valid_from, valid_to, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET
         encrypted_rationale = CASE WHEN excluded.encrypted_rationale != '' THEN excluded.encrypted_rationale ELSE kg_edges.encrypted_rationale END,
         weight = excluded.weight,
         valid_to = NULL,
         updated_at = excluded.updated_at`,
      [edgeId, fromId, relation, toId, encryptedRationale, weight, now, now]
    );
    edgesSaved++;
  }

  if (nodesSaved > 0 || edgesSaved > 0) {
    const evtId = `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const payload = encryptText(JSON.stringify({ nodesSaved, edgesSaved, sourceConvId }), username);
    await db.run(
      `INSERT INTO kg_events (id, event_type, encrypted_payload, created_at) VALUES (?, ?, ?, ?)`,
      [evtId, 'graph_consolidation', payload, now]
    );
  }

  return { nodesSaved, edgesSaved };
}

async function getFullGraph(username, { includeSuperseded = true } = {}) {
  if (!username) return { nodes: [], edges: [], events: [] };
  const db = await openUserGraphDb(username);

  const nodeSql = includeSuperseded
    ? `SELECT * FROM kg_nodes ORDER BY updated_at DESC LIMIT 250`
    : `SELECT * FROM kg_nodes WHERE valid_to IS NULL ORDER BY updated_at DESC LIMIT 250`;
  const rawNodes = await db.all(nodeSql);
  const rawEdges = await db.all(`SELECT * FROM kg_edges ORDER BY updated_at DESC LIMIT 400`);
  const rawEvents = await db.all(`SELECT * FROM kg_events ORDER BY created_at DESC LIMIT 50`);

  const nodes = rawNodes.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: r.label,
    summary: decryptText(r.encrypted_summary, username),
    confidence: r.confidence,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    sourceConvId: r.source_conv_id,
    updatedAt: r.updated_at
  }));

  const edges = rawEdges.map((r) => ({
    id: r.id,
    fromId: r.from_id,
    relation: r.relation,
    toId: r.to_id,
    rationale: r.encrypted_rationale ? decryptText(r.encrypted_rationale, username) : '',
    weight: r.weight,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    updatedAt: r.updated_at
  }));

  const events = rawEvents.map((e) => {
    let payload = {};
    try {
      payload = JSON.parse(decryptText(e.encrypted_payload, username) || '{}');
    } catch {}
    return { id: e.id, eventType: e.event_type, payload, createdAt: e.created_at };
  });

  return { nodes, edges, events };
}

async function queryRelevantGraph(username, queryText = '', limit = 10) {
  if (!username) return { nodes: [], edges: [], formatted: '' };
  const { nodes, edges } = await getFullGraph(username, { includeSuperseded: false });
  if (nodes.length === 0) return { nodes: [], edges: [], formatted: '' };

  const tokens = String(queryText || '')
    .toLowerCase()
    .split(/[^a-z0-9_+.-]+/)
    .filter((t) => t.length >= 2);

  const scored = nodes.map((n) => {
    const hay = `${n.kind} ${n.label} ${n.summary}`.toLowerCase();
    let score = n.confidence * 0.5;
    if (['preference', 'decision', 'lesson', 'constraint', 'goal'].includes(n.kind)) {
      score += 0.6;
    }
    tokens.forEach((tok) => {
      if (hay.includes(tok)) score += 1.5;
    });
    return { node: n, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const topNodes = scored.slice(0, limit).map((s) => s.node);
  const topIds = new Set(topNodes.map((n) => n.id));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const relevantEdges = edges
    .filter((e) => (topIds.has(e.fromId) || topIds.has(e.toId)) && !e.validTo)
    .slice(0, 12);

  const nodeLines = topNodes.map(
    (n) => `- [${n.kind.toUpperCase()}] **${n.label}**: ${n.summary} *(since ${n.validFrom.slice(0, 10)})*`
  );
  const edgeLines = relevantEdges.map((e) => {
    const fromLabel = nodeById.get(e.fromId)?.label || e.fromId;
    const toLabel = nodeById.get(e.toId)?.label || e.toId;
    return `- ${fromLabel} —[${e.relation}]→ ${toLabel}${e.rationale ? ` (${e.rationale})` : ''}`;
  });

  const formatted = [
    '\n[LEGACY KNOWLEDGE GRAPH — TEMPORAL COLLABORATOR MEMORY]:',
    ...nodeLines,
    ...(edgeLines.length ? ['Relations:', ...edgeLines] : [])
  ].join('\n');

  return { nodes: topNodes, edges: relevantEdges, formatted };
}

async function deleteGraphNode(username, nodeId) {
  if (!username || !nodeId) return false;
  const db = await openUserGraphDb(username);
  await db.run(`DELETE FROM kg_edges WHERE from_id = ? OR to_id = ?`, [nodeId, nodeId]);
  const res = await db.run(`DELETE FROM kg_nodes WHERE id = ?`, [nodeId]);
  return res.changes > 0;
}

async function clearUserGraph(username) {
  if (!username) return false;
  const db = await openUserGraphDb(username);
  await db.run(`DELETE FROM kg_edges`);
  await db.run(`DELETE FROM kg_nodes`);
  await db.run(`DELETE FROM kg_events`);
  return true;
}

/**
 * Heuristic + LLM post-conversation memory consolidation.
 * Captures architectural decisions, lessons learned, preferences, projects, and constraints.
 */
async function consolidateConversationMemory({
  username,
  userPrompt = '',
  assistantText = '',
  sourceConvId = null,
  customApiKey = ''
}) {
  if (!username || !userPrompt) return { nodesSaved: 0, edgesSaved: 0 };

  const heuristicNodes = [];
  const p = String(userPrompt);
  if (/\b(we chose|decided to|let'?s use|switch to|migrate to|architecture|prefer|standard)\b/i.test(p)) {
    heuristicNodes.push({
      kind: 'decision',
      label: p.substring(0, 64).replace(/\s+/g, ' ').trim(),
      summary: p.substring(0, 300),
      confidence: 0.72
    });
  }
  if (/\b(lesson|bug|root cause|never again|learned|fixed by|bottleneck)\b/i.test(`${p} ${assistantText}`)) {
    const lessonMatch = `${p}\n${assistantText}`.match(/(?:root cause|lesson|fixed by|bottleneck)[:\s-]+([^\n]{12,220})/i);
    if (lessonMatch && lessonMatch[1]) {
      heuristicNodes.push({
        kind: 'lesson',
        label: lessonMatch[1].substring(0, 60).trim(),
        summary: lessonMatch[1].trim(),
        confidence: 0.78
      });
    }
  }

  // Only spend an LLM extraction call when the turn carries substantive engineering/project/preference signal
  const isSubstantive = p.length >= 35 && /\b(project|build|stack|database|api|deploy|prefer|architecture|goal|deadline|lesson|bug|design|schema|always|never)\b/i.test(p);
  if (!isSubstantive) {
    return heuristicNodes.length ? upsertKnowledgeBatch(username, { nodes: heuristicNodes, sourceConvId }) : { nodesSaved: 0, edgesSaved: 0 };
  }

  try {
    const extraction = await callFastLlm({
      tier: 'lite',
      temperature: 0.15,
      maxOutputTokens: 900,
      customApiKey,
      timeoutMs: 9000,
      systemPrompt: `Extract durable long-term collaborator knowledge from a single conversation turn.
Return ONLY valid JSON:
{"nodes":[{"kind":"project|tech|decision|preference|lesson|constraint|goal|person","label":"short name","summary":"concise rationale or detail","confidence":0.85,"supersedes":"optional older label if replaced"}],"edges":[{"from":"label","relation":"USES|DECIDED|PREFERS|AVOIDS|LEARNED_FROM|DEPENDS_ON","to":"label","rationale":"short why"}]}
Ignore ephemeral chit-chat or generic questions. If nothing durable was shared, return {"nodes":[],"edges":[]}.`,
      userPrompt: `USER:\n${p.substring(0, 2000)}\n\nASSISTANT EXCERPT:\n${String(assistantText || '').substring(0, 1200)}`
    });

    if (extraction && extraction.text) {
      const parsed = parseJsonSafely(extraction.text, null);
      if (parsed && Array.isArray(parsed.nodes)) {
        const mergedNodes = [...parsed.nodes, ...heuristicNodes].slice(0, 8);
        const edges = Array.isArray(parsed.edges) ? parsed.edges.slice(0, 10) : [];
        if (mergedNodes.length > 0) {
          return await upsertKnowledgeBatch(username, { nodes: mergedNodes, edges, sourceConvId });
        }
      }
    }
  } catch {}

  return heuristicNodes.length ? upsertKnowledgeBatch(username, { nodes: heuristicNodes, sourceConvId }) : { nodesSaved: 0, edgesSaved: 0 };
}

module.exports = {
  openUserGraphDb,
  upsertKnowledgeBatch,
  getFullGraph,
  queryRelevantGraph,
  deleteGraphNode,
  clearUserGraph,
  consolidateConversationMemory
};
