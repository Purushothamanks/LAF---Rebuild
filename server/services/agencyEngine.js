const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openDatabase } = require('./sqliteAdapter');
const { execFile } = require('child_process');
const { hashUsername, encryptText, decryptText } = require('../security/encryption');

/**
 * Bounded Workspace Agency Engine (#8)
 * Tiered, workspace-jailed action registry with strict HITL (Human-in-the-Loop) approval
 * for any state-mutating, dependency-installing, committing, or deploying operation.
 */

const DATA_DIR = path.join(__dirname, '../../data/users');
const agencyDbPool = new Map();

function getAllowedRoots() {
  const raw = process.env.LAF_AGENCY_WORKSPACE || path.resolve(__dirname, '../..');
  return raw
    .split(',')
    .map((p) => path.resolve(p.trim()))
    .filter(Boolean);
}

const BLOCKED_PATH_PATTERNS = [
  /(^|[\\/])\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /credentials/i,
  /(^|[\\/])data[\\/]users([\\/]|$)/i,
  /(^|[\\/])\.git[\\/]config$/i,
  /node_modules/i
];

function resolveSafeWorkspacePath(relPath = '.', rootOverride = null) {
  const roots = getAllowedRoots();
  const base = rootOverride && roots.includes(path.resolve(rootOverride))
    ? path.resolve(rootOverride)
    : roots[0];

  const resolved = path.resolve(base, String(relPath || '.'));
  const insideRoot = roots.some((root) => {
    const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
    return resolved === root || resolved.startsWith(normalizedRoot);
  });

  if (!insideRoot) {
    throw new Error('Path escapes allowed LAF_AGENCY_WORKSPACE root.');
  }
  if (BLOCKED_PATH_PATTERNS.some((re) => re.test(resolved))) {
    throw new Error('Access to protected credential, key, or user vault path is blocked.');
  }

  return { resolved, base };
}

const ACTION_CATALOG = {
  // Tier 1: Autonomous Read-Only Observation
  git_status: { tier: 1, label: 'Git Working Tree Status', rollbackHint: 'Read-only' },
  git_diff: { tier: 1, label: 'Git Diff Summary', rollbackHint: 'Read-only' },
  git_log: { tier: 1, label: 'Recent Git Commits', rollbackHint: 'Read-only' },
  health_check: { tier: 1, label: 'Server & Workspace Health Check', rollbackHint: 'Read-only' },
  read_workspace_file: { tier: 1, label: 'Read Scoped Workspace File', rollbackHint: 'Read-only' },

  // Tier 2: Sandboxed Verification / Branching
  run_tests: { tier: 2, label: 'Run Backend Test Suite', rollbackHint: 'Non-destructive test run' },
  run_build_check: { tier: 2, label: 'Run Vite Production Build Check', rollbackHint: 'Rebuild dist/ anytime' },

  // Tier 3: Mandatory HITL Approval Queue
  write_workspace_file: { tier: 3, label: 'Write / Patch Workspace File', rollbackHint: 'Restore via git checkout -- <file>' },
  create_branch: { tier: 3, label: 'Create Git Feature Branch', rollbackHint: 'git checkout - && git branch -D <branch>' },
  git_commit: { tier: 3, label: 'Stage & Commit Workspace Changes', rollbackHint: 'git reset --soft HEAD~1' },
  npm_install: { tier: 3, label: 'Install NPM Package', rollbackHint: 'npm uninstall <pkg> & restore package-lock.json' },
  deploy_firebase: { tier: 3, label: 'Deploy Hosting to Firebase', rollbackHint: 'firebase hosting:rollback' }
};

async function openAgencyDb(username) {
  const userKey = hashUsername(username);
  if (agencyDbPool.has(userKey)) return agencyDbPool.get(userKey);

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const dbPath = path.join(DATA_DIR, `agency_${userKey}.db`);
  const db = await openDatabase(dbPath);

  await db.run(`
    CREATE TABLE IF NOT EXISTS agency_actions (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      tier INTEGER NOT NULL,
      params_enc TEXT NOT NULL,
      status TEXT NOT NULL,
      result_enc TEXT,
      rollback_hint TEXT,
      created_at TEXT NOT NULL,
      decided_at TEXT
    )
  `);

  agencyDbPool.set(userKey, db);
  return db;
}

function execSafeCommand(cmd, args, cwd, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
      resolve({
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || '').slice(0, 16000).trim(),
        stderr: String(stderr || (err && !stdout ? err.message : '')).slice(0, 8000).trim()
      });
    });
  });
}

async function executeAllowlistedAction(actionType, params = {}) {
  const workspace = getAllowedRoots()[0];
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  switch (actionType) {
    case 'git_status':
      return execSafeCommand('git', ['status', '--short', '--branch'], workspace, 5000);
    case 'git_diff':
      return execSafeCommand('git', ['diff', '--stat'], workspace, 5000);
    case 'git_log':
      return execSafeCommand('git', ['log', '-n', '8', '--oneline'], workspace, 5000);
    case 'health_check': {
      const mem = process.memoryUsage();
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          workspace,
          nodeVersion: process.version,
          uptimeSec: Math.round(process.uptime()),
          rssMb: Math.round(mem.rss / 1024 / 1024),
          localExecEnabled: process.env.LAF_ENABLE_LOCAL_EXECUTION !== 'false'
        }, null, 2),
        stderr: ''
      };
    }
    case 'read_workspace_file': {
      const { resolved } = resolveSafeWorkspacePath(params.filePath || 'package.json');
      if (!fs.existsSync(resolved)) {
        return { exitCode: 1, stdout: '', stderr: `File not found: ${params.filePath}` };
      }
      const content = fs.readFileSync(resolved, 'utf8').slice(0, 16000);
      return { exitCode: 0, stdout: content, stderr: '' };
    }
    case 'run_tests':
      return execSafeCommand(process.execPath, ['--test', 'server/tests/coreModules.test.js'], workspace, 25000);
    case 'run_build_check':
      return execSafeCommand(npmCmd, ['run', 'build'], workspace, 45000);
    case 'write_workspace_file': {
      const { resolved } = resolveSafeWorkspacePath(params.filePath);
      if (typeof params.content !== 'string') {
        throw new Error('File content string is required.');
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, params.content, 'utf8');
      return { exitCode: 0, stdout: `Wrote ${params.filePath} (${params.content.length} chars)`, stderr: '' };
    }
    case 'create_branch': {
      const branch = String(params.branch || '').trim();
      if (!/^[a-zA-Z0-9/_-]{2,60}$/.test(branch)) {
        throw new Error('Invalid branch name.');
      }
      return execSafeCommand('git', ['checkout', '-b', branch], workspace, 5000);
    }
    case 'git_commit': {
      const msg = String(params.message || '').trim();
      if (msg.length < 4 || msg.length > 140) {
        throw new Error('Commit message must be 4-140 characters.');
      }
      await execSafeCommand('git', ['add', '-u'], workspace, 5000);
      return execSafeCommand('git', ['commit', '-m', msg], workspace, 8000);
    }
    case 'npm_install': {
      const pkg = String(params.packageName || '').trim();
      if (!/^[a-zA-Z0-9@/._-]{1,80}$/.test(pkg) || pkg.startsWith('-')) {
        throw new Error('Invalid npm package name.');
      }
      return execSafeCommand(npmCmd, ['install', pkg], workspace, 60000);
    }
    case 'deploy_firebase': {
      const fbCmd = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
      return execSafeCommand(fbCmd, ['deploy', '--only', 'hosting'], workspace, 90000);
    }
    default:
      throw new Error(`Unknown agency action: ${actionType}`);
  }
}

async function proposeAction({ username, actionType, params = {}, autoRunSafe = true }) {
  const spec = ACTION_CATALOG[actionType];
  if (!spec) throw new Error(`Unsupported agency action "${actionType}"`);

  // Pre-validate safe paths early so invalid proposals fail cleanly
  if (params.filePath) {
    resolveSafeWorkspacePath(params.filePath);
  }

  const db = await openAgencyDb(username);
  const id = `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const paramsEnc = encryptText(JSON.stringify(params), username);

  // Tier 1 & Tier 2 run immediately when autoRunSafe is true; Tier 3 ALWAYS stays pending for HITL approval
  if (spec.tier <= 2 && autoRunSafe) {
    let result;
    let status = 'executed';
    try {
      result = await executeAllowlistedAction(actionType, params);
      if (result.exitCode !== 0) status = 'failed';
    } catch (err) {
      result = { exitCode: 1, stdout: '', stderr: err.message };
      status = 'failed';
    }

    const resultEnc = encryptText(JSON.stringify(result), username);
    await db.run(
      `INSERT INTO agency_actions (id, action_type, tier, params_enc, status, result_enc, rollback_hint, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, actionType, spec.tier, paramsEnc, status, resultEnc, spec.rollbackHint, now, now]
    );

    return {
      id,
      actionType,
      label: spec.label,
      tier: spec.tier,
      params,
      status,
      result,
      rollbackHint: spec.rollbackHint,
      createdAt: now,
      decidedAt: now
    };
  }

  await db.run(
    `INSERT INTO agency_actions (id, action_type, tier, params_enc, status, result_enc, rollback_hint, created_at, decided_at)
     VALUES (?, ?, ?, ?, 'pending', NULL, ?, ?, NULL)`,
    [id, actionType, spec.tier, paramsEnc, spec.rollbackHint, now]
  );

  return {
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
}

async function approveAction(username, actionId) {
  const db = await openAgencyDb(username);
  const row = await db.get(`SELECT * FROM agency_actions WHERE id = ?`, [actionId]);
  if (!row) throw new Error('Action not found.');
  if (row.status !== 'pending') throw new Error(`Action is already ${row.status}.`);

  const params = JSON.parse(decryptText(row.params_enc, username) || '{}');
  const now = new Date().toISOString();
  let result;
  let status = 'executed';
  try {
    result = await executeAllowlistedAction(row.action_type, params);
    if (result.exitCode !== 0) status = 'failed';
  } catch (err) {
    result = { exitCode: 1, stdout: '', stderr: err.message };
    status = 'failed';
  }

  const resultEnc = encryptText(JSON.stringify(result), username);
  await db.run(
    `UPDATE agency_actions SET status = ?, result_enc = ?, decided_at = ? WHERE id = ?`,
    [status, resultEnc, now, actionId]
  );

  return {
    id: row.id,
    actionType: row.action_type,
    label: ACTION_CATALOG[row.action_type]?.label || row.action_type,
    tier: row.tier,
    params,
    status,
    result,
    rollbackHint: row.rollback_hint,
    createdAt: row.created_at,
    decidedAt: now
  };
}

async function rejectAction(username, actionId) {
  const db = await openAgencyDb(username);
  const now = new Date().toISOString();
  const res = await db.run(
    `UPDATE agency_actions SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending'`,
    [now, actionId]
  );
  return res.changes > 0;
}

async function listActions(username, limit = 30) {
  const db = await openAgencyDb(username);
  const rows = await db.all(`SELECT * FROM agency_actions ORDER BY created_at DESC LIMIT ?`, [limit]);
  return rows.map((r) => {
    let params = {};
    let result = null;
    try { params = JSON.parse(decryptText(r.params_enc, username) || '{}'); } catch {}
    try { result = r.result_enc ? JSON.parse(decryptText(r.result_enc, username) || 'null') : null; } catch {}
    return {
      id: r.id,
      actionType: r.action_type,
      label: ACTION_CATALOG[r.action_type]?.label || r.action_type,
      tier: r.tier,
      params,
      status: r.status,
      result,
      rollbackHint: r.rollback_hint,
      createdAt: r.created_at,
      decidedAt: r.decided_at
    };
  });
}

module.exports = {
  ACTION_CATALOG,
  getAllowedRoots,
  resolveSafeWorkspacePath,
  proposeAction,
  approveAction,
  rejectAction,
  listActions
};
