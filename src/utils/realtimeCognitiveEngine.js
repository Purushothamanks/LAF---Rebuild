/**
 * LAF Browser Real-Time Cognitive & Sandbox Engine
 * Guarantees 100% real-time execution on static Firebase Hosting (lafsai.web.app)
 * for all 8 pillars whenever a Node/Express backend is not attached:
 *  - #1 Live Multimodal Symbiosis (direct Gemini Vision)
 *  - #2 Browser Sandbox (Isolated Web Worker for JS + Pyodide WASM for Python)
 *  - #3 Anticipatory Reasoning (post-turn bottleneck check + local store)
 *  - #4 Cross-Domain Synthesis (multi-stage Gemini pipeline)
 *  - #5 Nuance Calibration (telemetry + prompt heuristic)
 *  - #6 Legacy Knowledge Graph (per-user partitioned store + retrieval)
 *  - #7 Red-Team Shadow Auditor (static + adversarial critic)
 */

import { schedulePushUserVaultToSupabase } from './supabaseSync.js';

export function getClientGeminiKey(customApiKey = '') {
  const k1 = (customApiKey || '').trim();
  if (k1 && (k1.startsWith('AQ.') || k1.startsWith('AIza'))) return k1;

  try {
    const lsKey = typeof window !== 'undefined' ? (localStorage.getItem('laf_custom_api_key') || '').trim() : '';
    if (lsKey && (lsKey.startsWith('AQ.') || lsKey.startsWith('AIza'))) return lsKey;
  } catch {}

  const envKey =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY) ||
    (typeof process !== 'undefined' && (process.env?.VITE_GEMINI_API_KEY || process.env?.GEMINI_API_KEY)) ||
    '';
  return String(envKey || '').trim();
}

export async function callBrowserGemini({
  systemPrompt = '',
  userPrompt = '',
  inlineImages = [],
  customApiKey = '',
  tier = 'lite',
  temperature = 0.35,
  maxOutputTokens = 2048
}) {
  const apiKey = getClientGeminiKey(customApiKey);
  if (!apiKey) return null;

  const pools = {
    lite: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'],
    flash: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    deep: ['gemini-4-carbon', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    vision: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']
  };
  const models = pools[tier] || pools.lite;

  const parts = [];
  if (Array.isArray(inlineImages)) {
    inlineImages.forEach((img) => {
      if (!img?.data) return;
      const cleanData = String(img.data).replace(/^data:[^;]+;base64,/, '').trim();
      if (cleanData) {
        parts.push({ inlineData: { mimeType: img.mimeType || 'image/jpeg', data: cleanData } });
      }
    });
  }
  parts.push({ text: userPrompt });

  for (const model of models) {
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 14000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature, maxOutputTokens }
          }),
          signal: controller.signal
        }
      );
      clearTimeout(tid);
      if (!res.ok) continue;
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (raw && raw.trim()) {
        return {
          text: raw.replace(/<THOUGHT>[\s\S]*?<\/THOUGHT>/gi, '').replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '').trim(),
          model
        };
      }
    } catch {}
  }
  return null;
}

function parseJsonLoose(text = '', fallback = null) {
  if (!text) return fallback;
  const clean = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(clean);
  } catch {
    const obj = clean.match(/\{[\s\S]*\}/);
    if (obj) {
      try { return JSON.parse(obj[0]); } catch {}
    }
    return fallback;
  }
}

// =========================================================================
// #6 CLIENT-SIDE KNOWLEDGE GRAPH
// =========================================================================
function kgStorageKey(username = 'user') {
  return `laf_kg_v1_${String(username || 'user').trim().toLowerCase()}`;
}

export function getLocalGraph(username = 'user') {
  try {
    const raw = localStorage.getItem(kgStorageKey(username));
    if (!raw) return { nodes: [], edges: [], events: [] };
    const parsed = JSON.parse(raw);
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
      events: Array.isArray(parsed.events) ? parsed.events : []
    };
  } catch {
    return { nodes: [], edges: [], events: [] };
  }
}

function saveLocalGraph(username, graph) {
  try {
    localStorage.setItem(kgStorageKey(username), JSON.stringify({
      nodes: (graph.nodes || []).slice(0, 200),
      edges: (graph.edges || []).slice(0, 300),
      events: (graph.events || []).slice(0, 40)
    }));
  } catch {}
}

export function upsertLocalGraphBatch(username = 'user', { nodes = [], edges = [] } = {}, { skipCloudSync = false } = {}) {
  const graph = getLocalGraph(username);
  const now = new Date().toISOString();

  nodes.forEach((n) => {
    if (!n?.label) return;
    const kind = String(n.kind || 'tech').toLowerCase();
    const label = String(n.label).trim().slice(0, 120);
    if (n.supersedes) {
      graph.nodes.forEach((old) => {
        if (old.label.toLowerCase() === String(n.supersedes).toLowerCase() && !old.validTo) {
          old.validTo = now;
        }
      });
    }
    const existing = graph.nodes.find((x) => x.kind === kind && x.label.toLowerCase() === label.toLowerCase());
    if (existing) {
      existing.summary = String(n.summary || label).slice(0, 800);
      existing.confidence = Number(n.confidence ?? existing.confidence ?? 0.85);
      existing.validTo = null;
      existing.updatedAt = now;
    } else {
      graph.nodes.unshift({
        id: `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        label,
        summary: String(n.summary || label).slice(0, 800),
        confidence: Number(n.confidence ?? 0.85),
        validFrom: now,
        validTo: null,
        updatedAt: now
      });
    }
  });

  edges.forEach((e) => {
    if (!e?.from || !e?.to || !e?.relation) return;
    const rel = String(e.relation).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const exists = graph.edges.find(
      (x) => x.fromId === e.from && x.toId === e.to && x.relation === rel
    );
    if (!exists) {
      graph.edges.unshift({
        id: `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        fromId: e.from,
        relation: rel,
        toId: e.to,
        rationale: e.rationale || '',
        validFrom: now,
        validTo: null,
        updatedAt: now
      });
    }
  });

  saveLocalGraph(username, graph);
  if (!skipCloudSync) {
    schedulePushUserVaultToSupabase(username);
  }
  return graph;
}

export function deleteLocalGraphNode(username = 'user', nodeId) {
  const graph = getLocalGraph(username);
  graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
  graph.edges = graph.edges.filter((e) => e.fromId !== nodeId && e.toId !== nodeId);
  saveLocalGraph(username, graph);
  schedulePushUserVaultToSupabase(username);
  return graph;
}

export function clearLocalGraph(username = 'user') {
  const empty = { nodes: [], edges: [], events: [] };
  saveLocalGraph(username, empty);
  schedulePushUserVaultToSupabase(username);
  return empty;
}

export function queryLocalGraphFormatted(username = 'user', queryText = '', limit = 8) {
  const { nodes } = getLocalGraph(username);
  const active = nodes.filter((n) => !n.validTo);
  if (!active.length) return '';
  const tokens = String(queryText || '').toLowerCase().split(/[^a-z0-9_+.-]+/).filter((t) => t.length >= 2);
  const ranked = [...active].sort((a, b) => {
    const ha = `${a.kind} ${a.label} ${a.summary}`.toLowerCase();
    const hb = `${b.kind} ${b.label} ${b.summary}`.toLowerCase();
    const sa = tokens.reduce((acc, t) => acc + (ha.includes(t) ? 1 : 0), a.confidence || 0.5);
    const sb = tokens.reduce((acc, t) => acc + (hb.includes(t) ? 1 : 0), b.confidence || 0.5);
    return sb - sa;
  }).slice(0, limit);

  return `\n[LEGACY KNOWLEDGE GRAPH — ACTIVE MEMORY]:\n` + ranked
    .map((n) => `- [${n.kind.toUpperCase()}] **${n.label}**: ${n.summary}`)
    .join('\n');
}

// =========================================================================
// #5 CLIENT-SIDE NUANCE CALIBRATION
// =========================================================================
export function calibrateLocalNuance({ prompt = '', telemetry = {} } = {}) {
  const manual = telemetry?.manualMode && telemetry.manualMode !== 'auto' ? telemetry.manualMode : null;
  const p = String(prompt || '').toLowerCase();
  const hasTrace = /(traceback|exception|typeerror|referenceerror|syntaxerror|enoent|econnrefused)/i.test(prompt);
  const urgent = manual === 'urgent' || hasTrace || /\b(urgent|broken|crash|stuck|failing|error)\b/i.test(p);
  const creative = manual === 'creative' || /\b(brainstorm|imagine|invent|startup idea|cross-domain|novel)\b/i.test(p);
  const deep = manual === 'deep' || /\b(architecture|schema|distributed|scaling|concurrency|security model)\b/i.test(p);

  if (Number(telemetry?.errorPasteStreak || 0) >= 2 || Number(telemetry?.retryCount || 0) >= 2) {
    return {
      state: 'stressed',
      label: 'Calm & Action-Oriented',
      directive: '[NUANCE: FOCUSED SUPPORT] Lead with up to 3 clear, concrete steps to unblock immediately. Zero fluff.'
    };
  }
  if (urgent) {
    return {
      state: 'urgent_debug',
      label: 'Urgent Debug',
      directive: '[NUANCE: URGENT DEBUG] State the root cause and working code fix immediately without preamble.'
    };
  }
  if (creative) {
    return {
      state: 'exploratory_flow',
      label: 'Creative Flow',
      directive: '[NUANCE: EXPLORATORY FLOW] Offer lateral ideas, cross-domain analogies, and innovative prototypes.'
    };
  }
  if (deep) {
    return {
      state: 'deep_design',
      label: 'Deep Architecture',
      directive: '[NUANCE: DEEP DESIGN] Cover edge cases, security boundaries, schemas, and scaling trade-offs rigorously.'
    };
  }
  return { state: 'standard', label: 'Balanced', directive: '' };
}

// =========================================================================
// #4 SYNTHESIS, #7 RED-TEAM & #3 ANTICIPATORY (CLIENT FALLBACK)
// =========================================================================
export async function runClientSynthesis({ prompt, graphFormatted = '', customApiKey = '' }) {
  const s1 = await callBrowserGemini({
    tier: 'flash',
    temperature: 0.7,
    customApiKey,
    systemPrompt: 'Deconstruct the challenge into first principles and map it onto 2-3 orthogonal domains (biology, fluid dynamics, control theory, economics). Return concise JSON.',
    userPrompt: `${prompt}\n${graphFormatted}`
  });
  const s2 = await callBrowserGemini({
    tier: 'deep',
    temperature: 0.5,
    maxOutputTokens: 2800,
    customApiKey,
    systemPrompt: 'Synthesize a rigorous, execution-ready architecture/venture blueprint in Markdown with: ## First-Principles Core, ## Cross-Domain Synthesis Matrix, ## Feasibility Audit, and ## Execution Blueprint.',
    userPrompt: `REQUEST:\n${prompt}\n\nSTAGE 1 ANALYSIS:\n${s1?.text || ''}\n${graphFormatted}`
  });
  return s2 ? { text: s2.text, provider: `LAF Polymath Synthesis (${s2.model})` } : null;
}

export async function runClientRedTeamAudit({ prompt, draftText, customApiKey = '' }) {
  const hasDanger = /dangerouslySetInnerHTML|innerHTML\s*=|eval\s*\(|(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]*(\$\{[^}]+\}|\+\s*[a-zA-Z_])/i.test(draftText);
  const res = await callBrowserGemini({
    tier: 'lite',
    temperature: 0.1,
    maxOutputTokens: 1000,
    customApiKey,
    systemPrompt: 'Audit the draft for security flaws, edge-case bugs, or logical fallacies. Return ONLY JSON: {"status":"pass"|"warn","findings":[{"severity":"high","issue":"..."}],"needsPatch":boolean,"patchNotes":"..."}',
    userPrompt: `REQUEST:\n${prompt.slice(0, 1000)}\n\nSTATIC FLAG: ${hasDanger}\n\nDRAFT:\n${draftText.slice(0, 4000)}`
  });
  const parsed = parseJsonLoose(res?.text || '', { status: hasDanger ? 'warn' : 'pass', findings: [], needsPatch: hasDanger });
  if (!parsed?.needsPatch) {
    return {
      finalText: draftText,
      auditReport: { ran: true, status: parsed?.status || 'pass', findings: parsed?.findings || [], patched: false }
    };
  }
  const patched = await callBrowserGemini({
    tier: 'flash',
    temperature: 0.2,
    maxOutputTokens: 4096,
    customApiKey,
    systemPrompt: 'Fix every security flaw and bug listed while preserving the full structure of the response. Return ONLY the corrected response.',
    userPrompt: `ISSUES:\n${JSON.stringify(parsed.findings || [])}\n${parsed.patchNotes || ''}\n\nDRAFT:\n${draftText}`
  });
  return {
    finalText: patched?.text || draftText,
    auditReport: { ran: true, status: patched ? 'patched' : 'warn', findings: parsed.findings || [], patched: Boolean(patched) }
  };
}

function insightsKey(username = 'user') {
  return `laf_proactive_v1_${String(username || 'user').trim().toLowerCase()}`;
}

export function getLocalProactiveInsights(username = 'user') {
  try {
    const arr = JSON.parse(localStorage.getItem(insightsKey(username)) || '[]');
    return Array.isArray(arr) ? arr.filter((i) => !i.dismissed) : [];
  } catch {
    return [];
  }
}

export function dismissLocalProactiveInsight(username = 'user', id) {
  try {
    const arr = JSON.parse(localStorage.getItem(insightsKey(username)) || '[]');
    const next = arr.map((i) => (i.id === id ? { ...i, dismissed: true } : i));
    localStorage.setItem(insightsKey(username), JSON.stringify(next));
    schedulePushUserVaultToSupabase(username);
    return next.filter((i) => !i.dismissed);
  } catch {
    return [];
  }
}

export async function consolidateLocalTurnAndScan({ username, prompt, assistantText, customApiKey = '', onMemoriesExtracted = null }) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) return [];
  const hasPersonalSignal = /\b(i am|i'm|my name|call me|i work|i live|i'm from|based in|my role|my job|my stack|my tech|my project|i build|i'm building|i use|i prefer|my goal|my company|joined|studying|graduated|always reply|always write)\b/i.test(cleanPrompt);
  if (cleanPrompt.length < 14 || (!hasPersonalSignal && cleanPrompt.length < 40)) return [];

  const res = await callBrowserGemini({
    tier: 'lite',
    temperature: 0.1,
    maxOutputTokens: 1400,
    customApiKey,
    systemPrompt: `Extract ONLY explicit, durable facts STATED BY THE USER about themselves (NOT assistant suggestions, NOT questions, NOT hypotheticals, NOT bugs/errors, NOT random topics).
Allowed userMemories categories: "identity", "role", "tech_stack", "project", "preference", "fact".
Canonical keys:
- identity -> "Name"
- role -> "Role / Profession"
- tech_stack -> "Primary Tech Stack" (real tech/languages/frameworks ONLY)
- project -> "Active Project"
- preference -> "Preferences"
- fact -> "Location", "Company", "Placement", "Education", "Languages", "Contact Email", "Phone", "Certifications", "Internships", "Hobbies", etc.
If the user did NOT share any durable personal fact, return empty arrays [].
Return ONLY valid JSON:
{"userMemories":[{"category":"...","key":"...","value":"...","confidence":0.9}],"nodes":[{"kind":"project|tech|decision|preference|lesson|goal","label":"...","summary":"..."}],"edges":[{"from":"...","relation":"USES|DECIDED|PREFERS","to":"..."}],"insight":null | {"title":"...","severity":"warning","rationale":"...","recommendation":"..."}}`,
    userPrompt: `USER MESSAGE:\n${cleanPrompt.slice(0, 4500)}\n\nASSISTANT REPLY (context only — DO NOT extract facts the user didn't state):\n${String(assistantText || '').slice(0, 600)}`
  });

  const parsed = parseJsonLoose(res?.text || '', null);

  if (Array.isArray(parsed?.userMemories) && parsed.userMemories.length > 0 && typeof onMemoriesExtracted === 'function') {
    const validMems = parsed.userMemories
      .filter((m) => m?.category && m?.key && m?.value && Number(m.confidence ?? 0.9) >= 0.78)
      .map((m) => ({
        category: String(m.category).toLowerCase(),
        key: String(m.key).trim(),
        value: String(m.value).trim(),
        confidence: Number(m.confidence ?? 0.9),
        source: 'ai'
      }));
    if (validMems.length > 0) {
      try { onMemoriesExtracted(validMems); } catch {}
    }
  }

  if (parsed?.nodes?.length) {
    upsertLocalGraphBatch(username, { nodes: parsed.nodes, edges: parsed.edges || [] });
  }
  if (parsed?.insight?.title) {
    try {
      const existing = JSON.parse(localStorage.getItem(insightsKey(username)) || '[]');
      if (!existing.some((x) => !x.dismissed && x.title.toLowerCase() === parsed.insight.title.toLowerCase())) {
        existing.unshift({
          id: `ins_${Date.now()}`,
          ...parsed.insight,
          dismissed: false,
          createdAt: new Date().toISOString()
        });
        localStorage.setItem(insightsKey(username), JSON.stringify(existing.slice(0, 20)));
        schedulePushUserVaultToSupabase(username);
      }
    } catch {}
  }
  return getLocalProactiveInsights(username);
}

// =========================================================================
// #1 CLIENT-SIDE LIVE VISION FRAME ANALYZER
// =========================================================================
export async function analyzeLiveFrameClient({
  imageBase64,
  mimeType = 'image/jpeg',
  source = 'screen',
  userNote = '',
  question = '',
  recentObservations = [],
  customApiKey = ''
}) {
  const trimmedQuestion = String(question || '').trim();
  const hasQuestion = trimmedQuestion.length > 0;

  const systemPrompt = hasQuestion
    ? `You are LAF Live Co-Pilot viewing the user's entire live ${source}.
Read the ENTIRE visible page or window carefully (top to bottom, left to right — headers, navigation, main content, code, terminals, sidebars, and status areas) and answer the user's question accurately and thoroughly based on everything visible.
Always return a helpful answer in "observation" (never null).
Return ONLY JSON: {"status":"answer","severity":"tip"|"bug"|"warning","title":"short title","observation":"complete, well-structured answer referencing what is visible across the page or window"}`
    : `You are LAF Live Symbiosis Co-Pilot silently watching the user's ${source}.
Only report if you spot a visible bug, error, broken layout, security issue, or direct note. Do NOT repeat RECENT OBSERVATIONS.
Return ONLY JSON: {"status":"alert"|"watching","severity":"none"|"tip"|"bug"|"warning","title":"short title","observation":"1-2 sentences or null"}`;

  const userPrompt = hasQuestion
    ? `USER QUESTION: ${trimmedQuestion}\nFOCUS HINT: ${userNote || 'Read the entire visible page or window'}\nRECENT:\n${(recentObservations || []).join('\n') || 'None'}`
    : `NOTE: ${userNote || 'None'}\nRECENT:\n${(recentObservations || []).join('\n') || 'None'}`;

  const res = await callBrowserGemini({
    tier: hasQuestion ? 'flash' : 'vision',
    temperature: 0.25,
    maxOutputTokens: hasQuestion ? 1500 : 500,
    customApiKey,
    inlineImages: [{ data: imageBase64, mimeType }],
    systemPrompt,
    userPrompt
  });

  if (!res?.text) {
    if (hasQuestion) {
      return {
        success: false,
        status: 'error',
        severity: 'warning',
        title: 'Vision Unavailable',
        observation: 'Could not reach Vision AI right now. Please check your connection or API key.'
      };
    }
    return { success: true, status: 'watching', severity: 'none', observation: null };
  }
  const parsed = parseJsonLoose(res.text, null);
  if (parsed && typeof parsed === 'object') {
    const obs = parsed.observation || (hasQuestion ? res.text.slice(0, 500) : null);
    return {
      success: true,
      status: hasQuestion ? 'answer' : (obs ? (parsed.status || 'alert') : 'watching'),
      severity: parsed.severity || 'tip',
      title: parsed.title || (hasQuestion ? 'Live Answer' : 'Live Observation'),
      observation: obs
    };
  }
  return {
    success: true,
    status: hasQuestion ? 'answer' : 'alert',
    severity: 'tip',
    title: hasQuestion ? 'Live Answer' : 'Live Observation',
    observation: res.text.slice(0, hasQuestion ? 500 : 280)
  };
}

// =========================================================================
// #2 BROWSER REAL-TIME SANDBOX (ISOLATED JS WEB WORKER + PYODIDE PYTHON)
// =========================================================================
let pyodidePromise = null;

async function getPyodideInstance() {
  if (typeof window === 'undefined') throw new Error('Browser environment required');
  if (window.__lafPyodide) return window.__lafPyodide;
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      if (!window.loadPyodide) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.js';
          script.onload = resolve;
          script.onerror = () => reject(new Error('Failed to load Pyodide WebAssembly runtime.'));
          document.head.appendChild(script);
        });
      }
      const py = await window.loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/' });
      window.__lafPyodide = py;
      return py;
    })();
  }
  return pyodidePromise;
}

export async function runBrowserSandbox({ language = 'javascript', code = '', timeoutMs = 5000 }) {
  const lang = String(language || 'javascript').toLowerCase();
  const start = performance.now();

  if (lang.startsWith('py')) {
    try {
      const py = await getPyodideInstance();
      let stdout = '';
      let stderr = '';
      py.setStdout({ batched: (msg) => { stdout += msg + '\n'; } });
      py.setStderr({ batched: (msg) => { stderr += msg + '\n'; } });
      await py.runPythonAsync(code);
      return {
        executed: true,
        exitCode: 0,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
        driver: 'browser-pyodide-wasm',
        durationMs: Math.round(performance.now() - start)
      };
    } catch (err) {
      return {
        executed: true,
        exitCode: 1,
        stdout: '',
        stderr: String(err?.message || err),
        driver: 'browser-pyodide-wasm',
        durationMs: Math.round(performance.now() - start)
      };
    }
  }

  // Isolated JS Web Worker (network APIs shadowed for safety, 5s hard kill)
  return new Promise((resolve) => {
    const workerSrc = `
      const _logs = [];
      const _errs = [];
      const _fmt = (args) => args.map(a => {
        try { return typeof a === 'object' ? JSON.stringify(a) : String(a); } catch { return String(a); }
      }).join(' ');
      self.console = {
        log: (...a) => _logs.push(_fmt(a)),
        info: (...a) => _logs.push(_fmt(a)),
        warn: (...a) => _logs.push('[WARN] ' + _fmt(a)),
        error: (...a) => _errs.push(_fmt(a))
      };
      self.fetch = () => { throw new Error('Network disabled inside isolated browser sandbox'); };
      self.XMLHttpRequest = function() { throw new Error('Network disabled inside isolated browser sandbox'); };
      self.importScripts = () => { throw new Error('importScripts disabled'); };
      self.onmessage = async (e) => {
        try {
          const fn = new Function(e.data.code);
          const out = fn();
          if (out && typeof out.then === 'function') await out;
          self.postMessage({ exitCode: 0, stdout: _logs.join('\\n'), stderr: _errs.join('\\n') });
        } catch (err) {
          self.postMessage({ exitCode: 1, stdout: _logs.join('\\n'), stderr: (_errs.join('\\n') + '\\n' + (err?.stack || err?.message || err)).trim() });
        }
      };
    `;
    const blob = new Blob([workerSrc], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        executed: true,
        exitCode: 124,
        stdout: '',
        stderr: `Browser Sandbox Timeout (${timeoutMs}ms limit exceeded)`,
        driver: 'browser-web-worker',
        durationMs: Math.round(performance.now() - start)
      });
    }, timeoutMs);

    worker.onmessage = (e) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        executed: true,
        exitCode: e.data.exitCode ?? 0,
        stdout: e.data.stdout || '',
        stderr: e.data.stderr || '',
        driver: 'browser-web-worker',
        durationMs: Math.round(performance.now() - start)
      });
    };

    worker.onerror = (err) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        executed: true,
        exitCode: 1,
        stdout: '',
        stderr: err.message || 'Worker execution error',
        driver: 'browser-web-worker',
        durationMs: Math.round(performance.now() - start)
      });
    };

    worker.postMessage({ code });
  });
}
