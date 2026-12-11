import { schedulePushUserVaultToSupabase } from './supabaseSync.js';

/**
 * LAF 24/7 Serverless Cloud Workspace Agency (#8)
 * Operates directly from lafsai.web.app (phone or laptop) using the GitHub REST API
 * and GitHub Actions workflows — zero local PC or VPS server required.
 * Enforces sensitive-path blocking, Tier 1-2 safe execution, and Tier 3 HITL approvals.
 */

const DEFAULT_OWNER = 'Purushothamanks';
const DEFAULT_REPO = 'LAF---Rebuild';
const DEFAULT_BRANCH = 'main';
const WORKFLOW_FILE = 'laf-cloud-agency.yml';

const BLOCKED_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /credentials/i,
  /(^|\/)data\/users(\/|$)/i,
  /^\.git(\/|$)/i,
  /(^|\/)node_modules(\/|$)/i
];

export const CLOUD_ACTION_CATALOG = {
  cloud_health_check: { tier: 1, label: '24/7 Live Stack Health Check', rollbackHint: 'Read-only' },
  cloud_git_log: { tier: 1, label: 'GitHub Recent Commits', rollbackHint: 'Read-only' },
  cloud_actions_status: { tier: 1, label: 'GitHub Actions CI Status', rollbackHint: 'Read-only' },
  cloud_read_file: { tier: 1, label: 'Read Scoped Repo File', rollbackHint: 'Read-only' },
  cloud_run_ci: { tier: 2, label: 'Trigger Cloud Tests & Build (GitHub Actions)', rollbackHint: 'Non-destructive CI run' },
  cloud_create_branch: { tier: 3, label: 'Create GitHub Branch', rollbackHint: 'Delete branch on GitHub' },
  cloud_commit_file: { tier: 3, label: 'Commit File Change to GitHub', rollbackHint: 'Revert commit on GitHub' },
  cloud_deploy_hosting: { tier: 3, label: 'Deploy to Firebase Hosting via Cloud CI', rollbackHint: 'firebase hosting:rollback' }
};

function cfgKey(username = 'user') {
  return `laf_cloud_agency_cfg_${String(username || 'user').trim().toLowerCase()}`;
}

function actionsKey(username = 'user') {
  return `laf_cloud_agency_actions_${String(username || 'user').trim().toLowerCase()}`;
}

export function getCloudAgencyConfig(username = 'user') {
  try {
    const raw = localStorage.getItem(cfgKey(username));
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      owner: (parsed.owner || DEFAULT_OWNER).trim(),
      repo: (parsed.repo || DEFAULT_REPO).trim(),
      branch: (parsed.branch || DEFAULT_BRANCH).trim(),
      githubToken: (parsed.githubToken || '').trim()
    };
  } catch {
    return { owner: DEFAULT_OWNER, repo: DEFAULT_REPO, branch: DEFAULT_BRANCH, githubToken: '' };
  }
}

export function saveCloudAgencyConfig(username = 'user', cfg = {}) {
  const next = {
    owner: String(cfg.owner || DEFAULT_OWNER).trim(),
    repo: String(cfg.repo || DEFAULT_REPO).trim(),
    branch: String(cfg.branch || DEFAULT_BRANCH).trim(),
    githubToken: String(cfg.githubToken || '').trim()
  };
  try {
    localStorage.setItem(cfgKey(username), JSON.stringify(next));
    schedulePushUserVaultToSupabase(username);
  } catch {}
  return next;
}

export function listCloudActions(username = 'user') {
  try {
    const arr = JSON.parse(localStorage.getItem(actionsKey(username)) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveCloudActions(username, list) {
  try {
    localStorage.setItem(actionsKey(username), JSON.stringify((list || []).slice(0, 30)));
    schedulePushUserVaultToSupabase(username);
  } catch {}
}

export function assertSafeRepoPath(filePath = '') {
  const clean = String(filePath || '').replace(/^\/+/, '').trim();
  if (!clean || clean.includes('..') || clean.includes('\\')) {
    throw new Error('Invalid repository path (no .. or backslashes allowed).');
  }
  if (BLOCKED_PATH_PATTERNS.some((re) => re.test(clean))) {
    throw new Error('Access to protected secret, key, or vault path is blocked.');
  }
  return clean;
}

function encodeBase64Utf8(str = '') {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Utf8(b64 = '') {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function githubFetch(path, cfg, options = {}) {
  const headers = {
    'Accept': 'application/vnd.github+json',
    ...(cfg.githubToken ? { 'Authorization': `Bearer ${cfg.githubToken}` } : {}),
    ...(options.body ? { 'Content-Type': 'application/json' } : {})
  };
  const res = await fetch(`https://api.github.com${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : {}; } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

async function executeCloudAction(actionType, params, cfg) {
  const { owner, repo, branch } = cfg;

  switch (actionType) {
    case 'cloud_health_check': {
      const checks = {};
      try {
        const gh = await githubFetch(`/repos/${owner}/${repo}`, cfg);
        checks.githubRepo = gh.ok ? `ONLINE (${gh.json?.full_name}, default: ${gh.json?.default_branch})` : `HTTP ${gh.status}`;
      } catch (e) {
        checks.githubRepo = `ERR: ${e.message}`;
      }

      const supaUrl = import.meta.env?.VITE_SUPABASE_URL;
      const supaKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;
      if (supaUrl && supaKey) {
        try {
          const sr = await fetch(`${supaUrl}/rest/v1/laf_user_vault?select=user_hash&limit=1`, {
            headers: { apikey: supaKey, Authorization: `Bearer ${supaKey}` }
          });
          checks.supabaseVault = sr.ok ? 'ONLINE (HTTP 200 E2EE)' : `HTTP ${sr.status}`;
        } catch (e) {
          checks.supabaseVault = `ERR: ${e.message}`;
        }
      } else {
        checks.supabaseVault = 'Not configured';
      }

      checks.mode = '24/7 Serverless Cloud Agency';
      checks.tokenConfigured = Boolean(cfg.githubToken);
      return { exitCode: 0, stdout: JSON.stringify(checks, null, 2), stderr: '' };
    }

    case 'cloud_git_log': {
      const r = await githubFetch(`/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=8`, cfg);
      if (!r.ok) return { exitCode: 1, stdout: '', stderr: r.json?.message || `GitHub HTTP ${r.status}` };
      const lines = (r.json || []).map((c) => `${c.sha.slice(0, 7)} ${c.commit?.message?.split('\n')[0] || ''}`);
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    case 'cloud_actions_status': {
      const r = await githubFetch(`/repos/${owner}/${repo}/actions/runs?per_page=6`, cfg);
      if (!r.ok) return { exitCode: 1, stdout: '', stderr: r.json?.message || `GitHub HTTP ${r.status}` };
      const runs = (r.json?.workflow_runs || []).map(
        (w) => `#${w.run_number} [${w.status}/${w.conclusion || 'running'}] ${w.name} (${w.head_sha?.slice(0, 7)})`
      );
      return { exitCode: 0, stdout: runs.length ? runs.join('\n') : 'No workflow runs yet.', stderr: '' };
    }

    case 'cloud_read_file': {
      const cleanPath = assertSafeRepoPath(params.filePath || 'package.json');
      const r = await githubFetch(`/repos/${owner}/${repo}/contents/${encodeURIComponent(cleanPath).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`, cfg);
      if (!r.ok) return { exitCode: 1, stdout: '', stderr: r.json?.message || `GitHub HTTP ${r.status}` };
      const content = r.json?.content ? decodeBase64Utf8(r.json.content).slice(0, 16000) : '';
      return { exitCode: 0, stdout: content, stderr: '' };
    }

    case 'cloud_run_ci':
    case 'cloud_deploy_hosting': {
      if (!cfg.githubToken) {
        return { exitCode: 1, stdout: '', stderr: 'GitHub Token (actions:write / workflow scope) is required to dispatch workflows.' };
      }
      const deployFlag = actionType === 'cloud_deploy_hosting' ? 'true' : 'false';
      const r = await githubFetch(`/repos/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`, cfg, {
        method: 'POST',
        body: { ref: branch, inputs: { deploy_hosting: deployFlag } }
      });
      if (!r.ok) {
        return { exitCode: 1, stdout: '', stderr: r.json?.message || `Workflow dispatch HTTP ${r.status}` };
      }
      return {
        exitCode: 0,
        stdout: `Dispatched ${WORKFLOW_FILE} on ${owner}/${repo}@${branch} (deploy_hosting=${deployFlag}). Check "CI Runs" in ~5s.`,
        stderr: ''
      };
    }

    case 'cloud_create_branch': {
      if (!cfg.githubToken) return { exitCode: 1, stdout: '', stderr: 'GitHub Token (contents:write) is required.' };
      const newBranch = String(params.branchName || '').trim();
      if (!/^[a-zA-Z0-9/_-]{2,60}$/.test(newBranch)) {
        return { exitCode: 1, stdout: '', stderr: 'Invalid branch name.' };
      }
      const baseRef = await githubFetch(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, cfg);
      if (!baseRef.ok) return { exitCode: 1, stdout: '', stderr: baseRef.json?.message || `Base ref HTTP ${baseRef.status}` };
      const sha = baseRef.json?.object?.sha;
      const createRes = await githubFetch(`/repos/${owner}/${repo}/git/refs`, cfg, {
        method: 'POST',
        body: { ref: `refs/heads/${newBranch}`, sha }
      });
      if (!createRes.ok) return { exitCode: 1, stdout: '', stderr: createRes.json?.message || `Create ref HTTP ${createRes.status}` };
      return { exitCode: 0, stdout: `Created branch "${newBranch}" from ${branch} (${sha.slice(0, 7)})`, stderr: '' };
    }

    case 'cloud_commit_file': {
      if (!cfg.githubToken) return { exitCode: 1, stdout: '', stderr: 'GitHub Token (contents:write) is required.' };
      const cleanPath = assertSafeRepoPath(params.filePath);
      const message = String(params.message || '').trim();
      if (message.length < 4) return { exitCode: 1, stdout: '', stderr: 'Commit message must be at least 4 characters.' };
      if (typeof params.content !== 'string') return { exitCode: 1, stdout: '', stderr: 'File content is required.' };

      const encodedPath = encodeURIComponent(cleanPath).replace(/%2F/g, '/');
      const existing = await githubFetch(`/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, cfg);
      const existingSha = existing.ok ? existing.json?.sha : undefined;

      const putRes = await githubFetch(`/repos/${owner}/${repo}/contents/${encodedPath}`, cfg, {
        method: 'PUT',
        body: {
          message,
          content: encodeBase64Utf8(params.content),
          branch,
          ...(existingSha ? { sha: existingSha } : {})
        }
      });
      if (!putRes.ok) return { exitCode: 1, stdout: '', stderr: putRes.json?.message || `Commit HTTP ${putRes.status}` };
      const newSha = putRes.json?.commit?.sha?.slice(0, 7) || 'committed';
      return { exitCode: 0, stdout: `Committed ${cleanPath} to ${owner}/${repo}@${branch} (commit ${newSha})`, stderr: '' };
    }

    default:
      return { exitCode: 1, stdout: '', stderr: `Unknown cloud action: ${actionType}` };
  }
}

export async function proposeCloudAction(username = 'user', { actionType, params = {} }) {
  const spec = CLOUD_ACTION_CATALOG[actionType];
  if (!spec) throw new Error(`Unsupported cloud agency action: ${actionType}`);
  if (params.filePath) assertSafeRepoPath(params.filePath);

  const cfg = getCloudAgencyConfig(username);
  const id = `cact_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const history = listCloudActions(username);

  if (spec.tier <= 2) {
    const result = await executeCloudAction(actionType, params, cfg);
    const entry = {
      id,
      actionType,
      label: spec.label,
      tier: spec.tier,
      params,
      status: result.exitCode === 0 ? 'executed' : 'failed',
      result,
      rollbackHint: spec.rollbackHint,
      createdAt: now,
      decidedAt: now
    };
    saveCloudActions(username, [entry, ...history]);
    return entry;
  }

  const pending = {
    id,
    actionType,
    label: spec.label,
    tier: spec.tier,
    params,
    status: 'pending',
    result: null,
    rollbackHint: spec.rollbackHint,
    createdAt: now,
    decidedAt: null
  };
  saveCloudActions(username, [pending, ...history]);
  return pending;
}

export async function approveCloudAction(username = 'user', actionId) {
  const history = listCloudActions(username);
  const idx = history.findIndex((a) => a.id === actionId);
  if (idx === -1) throw new Error('Action not found.');
  const target = history[idx];
  if (target.status !== 'pending') throw new Error(`Action already ${target.status}.`);

  const cfg = getCloudAgencyConfig(username);
  const result = await executeCloudAction(target.actionType, target.params || {}, cfg);
  const updated = {
    ...target,
    status: result.exitCode === 0 ? 'executed' : 'failed',
    result,
    decidedAt: new Date().toISOString()
  };
  history[idx] = updated;
  saveCloudActions(username, history);
  return updated;
}

export function rejectCloudAction(username = 'user', actionId) {
  const history = listCloudActions(username);
  const idx = history.findIndex((a) => a.id === actionId && a.status === 'pending');
  if (idx === -1) return false;
  history[idx] = {
    ...history[idx],
    status: 'rejected',
    decidedAt: new Date().toISOString()
  };
  saveCloudActions(username, history);
  return true;
}
