const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { queryRelevantGraph } = require('./knowledgeGraph');
const { readUserDb, saveUserDb } = require('./database');
const { callFastLlm, parseJsonSafely } = require('./llmHelper');

/**
 * Advanced Anticipatory Reasoning Engine (#3)
 * Runs asynchronously post-chat or on workspace scans to detect future bottlenecks,
 * architectural contradictions, dependency risks, or goal/deadline conflicts before they hit.
 */

const WORKSPACE_ROOT = path.resolve(process.env.LAF_AGENCY_WORKSPACE || path.join(__dirname, '../..'));

function execGitAsync(args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: WORKSPACE_ROOT, timeout: 3000, windowsHide: true }, (err, stdout) => {
      resolve(err ? '' : String(stdout || '').trim());
    });
  });
}

async function collectWorkspaceSignals() {
  const signals = {};
  try {
    signals.gitStatus = await execGitAsync(['status', '--short']);
    signals.gitDiffStat = await execGitAsync(['diff', '--stat']);
    const pkgPath = path.join(WORKSPACE_ROOT, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      signals.dependencies = Object.keys(pkg.dependencies || {});
    }
  } catch {}
  return signals;
}

function getProactiveInsights(username) {
  if (!username) return [];
  const db = readUserDb(username);
  return Array.isArray(db.proactiveInsights) ? db.proactiveInsights : [];
}

function saveProactiveInsight(username, insight) {
  if (!username || !insight || !insight.title) return null;
  const db = readUserDb(username);
  if (!Array.isArray(db.proactiveInsights)) db.proactiveInsights = [];

  const duplicate = db.proactiveInsights.find(
    (item) => !item.dismissed && item.title.toLowerCase() === insight.title.toLowerCase()
  );
  if (duplicate) return duplicate;

  const entry = {
    id: `ins_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: String(insight.title).substring(0, 120),
    severity: ['info', 'warning', 'critical'].includes(insight.severity) ? insight.severity : 'warning',
    rationale: String(insight.rationale || '').substring(0, 500),
    recommendation: String(insight.recommendation || '').substring(0, 400),
    confidence: Math.min(1, Math.max(0.5, Number(insight.confidence || 0.8))),
    dismissed: false,
    createdAt: new Date().toISOString()
  };

  db.proactiveInsights.unshift(entry);
  db.proactiveInsights = db.proactiveInsights.slice(0, 20);
  saveUserDb(username, db);
  return entry;
}

function dismissProactiveInsight(username, insightId) {
  if (!username || !insightId) return false;
  const db = readUserDb(username);
  if (!Array.isArray(db.proactiveInsights)) return false;
  const target = db.proactiveInsights.find((i) => i.id === insightId);
  if (!target) return false;
  target.dismissed = true;
  saveUserDb(username, db);
  return true;
}

async function runAnticipatoryCheck({
  username,
  recentPrompt = '',
  assistantText = '',
  customApiKey = '',
  includeWorkspace = false
}) {
  if (!username) return [];

  const graph = await queryRelevantGraph(username, recentPrompt, 8);
  const workspaceSignals = includeWorkspace ? await collectWorkspaceSignals() : null;

  // Heuristic fast checks (zero-latency, works even offline)
  const created = [];
  const combined = `${recentPrompt}\n${assistantText}`;
  if (/sqlite|json file/i.test(combined) && /(high concurrency|10,?000|concurrent writes|multi-instance|horizontal scal)/i.test(combined)) {
    const saved = saveProactiveInsight(username, {
      title: 'Concurrency Bottleneck on File/SQLite Store',
      severity: 'warning',
      rationale: 'Current file/SQLite persistence works great for single-node or per-user isolated loads, but multi-instance horizontal scaling or heavy concurrent writes will lock.',
      recommendation: 'Plan a write queue or PostgreSQL/Redis pool before scaling across multiple workers.',
      confidence: 0.84
    });
    if (saved) created.push(saved);
  }

  // LLM anticipatory pass only when substantive architecture/workspace context exists
  if (!includeWorkspace && recentPrompt.length < 40) {
    return created;
  }

  try {
    const llmRes = await callFastLlm({
      tier: 'lite',
      temperature: 0.2,
      maxOutputTokens: 900,
      customApiKey,
      timeoutMs: 9000,
      systemPrompt: `You are LAF's Anticipatory Reasoning Critic.
Compare the user's current work and workspace signals against their Knowledge Graph history.
ONLY surface high-confidence (>= 0.78) proactive warnings about real future bottlenecks, schema/architecture mismatches, security drift, or deadline risks.
Return ONLY valid JSON: {"insights":[{"title":"...","severity":"info|warning|critical","rationale":"...","recommendation":"...","confidence":0.82}]}
If nothing urgent stands out, return {"insights":[]}.`,
      userPrompt: `RECENT PROMPT:\n${recentPrompt.substring(0, 1500)}\n\nASSISTANT EXCERPT:\n${assistantText.substring(0, 1000)}\n${graph.formatted || ''}\n${workspaceSignals ? `\nWORKSPACE SIGNALS:\n${JSON.stringify(workspaceSignals)}` : ''}`
    });

    const parsed = parseJsonSafely(llmRes?.text || '', null);
    if (parsed && Array.isArray(parsed.insights)) {
      for (const item of parsed.insights) {
        if (Number(item.confidence || 0) >= 0.78 && item.title) {
          const saved = saveProactiveInsight(username, item);
          if (saved) created.push(saved);
        }
      }
    }
  } catch {}

  return created;
}

module.exports = {
  getProactiveInsights,
  saveProactiveInsight,
  dismissProactiveInsight,
  runAnticipatoryCheck
};
