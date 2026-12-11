const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { callFastLlm } = require('./llmHelper');

/**
 * Deep Contextual Sandbox Integration (#2)
 * Dual-driver ephemeral code execution & verification engine:
 *  - Driver 1: Docker (--rm --network=none --memory=256m --cpus=0.5 --pids-limit=64) if Docker daemon is present
 *  - Driver 2: Isolated ephemeral temp-directory subprocess (Node / Python) with stripped env,
 *              static dangerous-import blocking, 8s timeout, 64KB output cap, and guaranteed cleanup.
 */

const SANDBOX_ROOT = path.join(__dirname, '../../tmp_sandbox');
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_OUTPUT_BYTES = 64 * 1024;

let cachedDockerAvailable = null;

function isDockerAvailable() {
  if (cachedDockerAvailable !== null) return cachedDockerAvailable;
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 1500 });
    cachedDockerAvailable = true;
  } catch {
    cachedDockerAvailable = false;
  }
  return cachedDockerAvailable;
}

function isLocalExecutionEnabled(overrideAllow = false) {
  if (overrideAllow) return true;
  return process.env.LAF_ENABLE_LOCAL_EXECUTION !== 'false';
}

function normalizeLanguage(lang = '') {
  const l = String(lang || '').toLowerCase().trim();
  if (['js', 'javascript', 'node', 'nodejs', 'mjs'].includes(l)) return 'javascript';
  if (['py', 'python', 'python3'].includes(l)) return 'python';
  return l;
}

function checkStaticSecurity(language, code = '') {
  const src = String(code || '');
  if (!src.trim()) return 'Code payload cannot be empty.';
  if (src.length > 50000) return 'Code payload exceeds 50KB sandbox limit.';

  if (language === 'javascript') {
    const blockedJs = [
      { re: /\bchild_process\b/i, msg: 'child_process is blocked in ephemeral sandbox' },
      { re: /\bcluster\b/i, msg: 'cluster module is blocked in ephemeral sandbox' },
      { re: /\bworker_threads\b/i, msg: 'worker_threads is blocked in ephemeral sandbox' },
      { re: /\bprocess\.env\b/i, msg: 'process.env access is blocked in ephemeral sandbox' },
      { re: /\bprocess\.binding\b|\bprocess\.dlopen\b/i, msg: 'native process bindings are blocked' },
      { re: /\.\.[/\\]/, msg: 'parent directory traversal (../) is blocked' }
    ];
    for (const rule of blockedJs) {
      if (rule.re.test(src)) return rule.msg;
    }
  } else if (language === 'python') {
    const blockedPy = [
      { re: /\bimport\s+subprocess\b|\bfrom\s+subprocess\b/i, msg: 'subprocess module is blocked in ephemeral sandbox' },
      { re: /\bimport\s+shutil\b|\bfrom\s+shutil\b/i, msg: 'shutil module is blocked in ephemeral sandbox' },
      { re: /\bimport\s+ctypes\b|\bfrom\s+ctypes\b/i, msg: 'ctypes module is blocked in ephemeral sandbox' },
      { re: /\bos\.(system|popen|exec|spawn|environ|remove|rmdir|unlink)\b/i, msg: 'privileged os call is blocked in ephemeral sandbox' },
      { re: /\.\.[/\\]/, msg: 'parent directory traversal (../) is blocked' }
    ];
    for (const rule of blockedPy) {
      if (rule.re.test(src)) return rule.msg;
    }
  } else {
    return `Unsupported backend sandbox language "${language}". Supported: javascript, python.`;
  }

  return null;
}

function getCapabilities() {
  const docker = isDockerAvailable();
  let pythonBin = null;
  for (const candidate of ['python', 'python3', 'py']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore', timeout: 1500 });
      pythonBin = candidate;
      break;
    } catch {}
  }

  return {
    enabled: isLocalExecutionEnabled(),
    docker,
    node: process.version,
    python: pythonBin,
    drivers: docker ? ['docker', 'isolated-subprocess', 'browser-iframe'] : ['isolated-subprocess', 'browser-iframe']
  };
}

function runSubprocess({ cmd, args, cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const child = spawn(cmd, args, {
      cwd,
      env: {
        PATH: process.env.PATH || '',
        NODE_ENV: 'sandbox',
        PYTHONIOENCODING: 'utf-8',
        PYTHONDONTWRITEBYTECODE: '1'
      },
      windowsHide: true
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString('utf8').slice(0, MAX_OUTPUT_BYTES - stdout.length);
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString('utf8').slice(0, MAX_OUTPUT_BYTES - stderr.length);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        executed: false,
        exitCode: 1,
        stdout,
        stderr: err.message,
        timedOut,
        durationMs: Date.now() - start
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        executed: true,
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout: stdout.trimEnd(),
        stderr: timedOut ? `${stderr}\n[SANDBOX TIMEOUT] Execution exceeded ${timeoutMs}ms limit.`.trim() : stderr.trimEnd(),
        timedOut,
        durationMs: Date.now() - start
      });
    });
  });
}

async function runInSandbox({
  language = 'javascript',
  code = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowLocal = false
} = {}) {
  if (!isLocalExecutionEnabled(allowLocal)) {
    return {
      executed: false,
      blocked: true,
      exitCode: 1,
      stdout: '',
      stderr: 'Backend sandbox execution is disabled by configuration.',
      driver: 'disabled',
      durationMs: 0
    };
  }

  const lang = normalizeLanguage(language);
  const securityViolation = checkStaticSecurity(lang, code);
  if (securityViolation) {
    return {
      executed: false,
      blocked: true,
      exitCode: 1,
      stdout: '',
      stderr: `Security Policy Blocked: ${securityViolation}`,
      driver: 'policy-guard',
      durationMs: 0
    };
  }

  const runId = `sbx_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const sandboxDir = path.join(SANDBOX_ROOT, runId);
  fs.mkdirSync(sandboxDir, { recursive: true });

  const fileName = lang === 'python' ? 'main.py' : 'main.js';
  const entryPath = path.join(sandboxDir, fileName);
  fs.writeFileSync(entryPath, code, 'utf8');

  try {
    const clampedTimeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 1000), 15000);
    if (isDockerAvailable()) {
      const image = lang === 'python' ? 'python:3.13-alpine' : 'node:22-alpine';
      const innerCmd = lang === 'python' ? ['python', fileName] : ['node', fileName];
      const res = await runSubprocess({
        cmd: 'docker',
        args: [
          'run', '--rm',
          '--network=none',
          '--memory=256m',
          '--cpus=0.5',
          '--pids-limit=64',
          '-v', `${sandboxDir}:/work:ro`,
          '-w', '/work',
          image,
          ...innerCmd
        ],
        cwd: sandboxDir,
        timeoutMs: clampedTimeout
      });
      return { ...res, driver: `docker (${image})`, language: lang };
    }

    const cmd = lang === 'python' ? (getCapabilities().python || 'python') : process.execPath;
    const args = lang === 'python' ? ['-I', fileName] : ['--max-old-space-size=128', fileName];
    const res = await runSubprocess({
      cmd,
      args,
      cwd: sandboxDir,
      timeoutMs: clampedTimeout
    });
    return { ...res, driver: `isolated-${lang}-subprocess`, language: lang };
  } finally {
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runVerifiedCodeLoop({
  code = '',
  language = 'javascript',
  customApiKey = '',
  maxAttempts = 2,
  allowLocal = false
} = {}) {
  let currentCode = String(code || '').trim();
  const attempts = [];
  let lastResult = null;

  for (let i = 1; i <= Math.max(1, maxAttempts); i++) {
    lastResult = await runInSandbox({ language, code: currentCode, allowLocal });
    attempts.push({
      attempt: i,
      exitCode: lastResult.exitCode,
      stdout: lastResult.stdout,
      stderr: lastResult.stderr,
      durationMs: lastResult.durationMs,
      driver: lastResult.driver
    });

    if (lastResult.executed && lastResult.exitCode === 0) {
      return {
        verified: true,
        code: currentCode,
        attempts,
        result: lastResult
      };
    }

    if (lastResult.blocked || i === maxAttempts) {
      break;
    }

    // Attempt AI self-heal from stderr
    const fix = await callFastLlm({
      tier: 'flash',
      temperature: 0.2,
      maxOutputTokens: 2048,
      customApiKey,
      timeoutMs: 12000,
      systemPrompt: `Fix the ${language} code based on the sandbox error output. Return ONLY raw runnable ${language} code without markdown fences or prose.`,
      userPrompt: `FAILING CODE:\n${currentCode}\n\nSANDBOX STDERR:\n${lastResult.stderr}\n\nSTDOUT:\n${lastResult.stdout}`
    });

    if (!fix || !fix.text) break;
    currentCode = fix.text
      .replace(/^```[a-z0-9_-]*\n/i, '')
      .replace(/```$/i, '')
      .trim();
  }

  return {
    verified: Boolean(lastResult?.executed && lastResult?.exitCode === 0),
    code: currentCode,
    attempts,
    result: lastResult
  };
}

module.exports = {
  isDockerAvailable,
  getCapabilities,
  checkStaticSecurity,
  runInSandbox,
  runVerifiedCodeLoop
};
