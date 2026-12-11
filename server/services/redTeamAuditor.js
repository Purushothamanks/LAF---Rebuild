const { callFastLlm, parseJsonSafely } = require('./llmHelper');

/**
 * Self-Correction & Red-Teaming Shadow Auditor (#7)
 * Audits generated code, SQL, APIs, and system strategies before final delivery.
 * Detects security flaws (XSS, SQLi, SSRF, path traversal, auth gaps), race conditions,
 * and edge-case bugs, and optionally runs a sandbox smoke test on extracted snippets.
 */

function shouldAutoAudit(prompt = '', draftText = '') {
  const hasCodeBlock = /```[a-z0-9_-]*\n[\s\S]+?```/i.test(draftText);
  const highStakesPattern = /\b(auth|login|jwt|sql|query|password|encrypt|api|endpoint|express|server|docker|deploy|database|schema|security|middleware|upload|webhook|payment)\b/i;
  return hasCodeBlock || highStakesPattern.test(`${prompt} ${draftText}`);
}

function runStaticHeuristicChecks(draftText = '') {
  const findings = [];
  if (/dangerouslySetInnerHTML|innerHTML\s*=|eval\s*\(|new Function\s*\(/i.test(draftText)) {
    findings.push({
      severity: 'high',
      issue: 'Potential XSS / dynamic code evaluation sink detected (innerHTML / eval / Function).'
    });
  }
  if (/(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]*(\$\{[^}]+\}|\+\s*[a-zA-Z_])/i.test(draftText)) {
    findings.push({
      severity: 'critical',
      issue: 'Possible string-interpolated SQL query; parameterized placeholders should be enforced.'
    });
  }
  if (/cors\(\s*\)|origin:\s*['"]\*['"]/i.test(draftText)) {
    findings.push({
      severity: 'medium',
      issue: 'Wildcard CORS origin detected; restrict origins in production.'
    });
  }
  return findings;
}

async function auditGeneratedResponse({
  prompt = '',
  draftText = '',
  customApiKey = '',
  forceAudit = false,
  sandboxRunner = null
}) {
  if (!draftText || typeof draftText !== 'string') {
    return {
      finalText: draftText,
      auditReport: { ran: false, status: 'skipped', findings: [], patched: false, sandboxVerified: false }
    };
  }

  const shouldRun = forceAudit || shouldAutoAudit(prompt, draftText);
  if (!shouldRun) {
    return {
      finalText: draftText,
      auditReport: { ran: false, status: 'skipped', findings: [], patched: false, sandboxVerified: false }
    };
  }

  const staticFindings = runStaticHeuristicChecks(draftText);

  // Optional live sandbox smoke verification on first runnable JS/Python block
  let sandboxVerified = false;
  let sandboxFailure = null;
  if (typeof sandboxRunner === 'function') {
    const match = draftText.match(/```(js|javascript|node|python|py)\n([\s\S]*?)```/i);
    if (match) {
      const lang = match[1].toLowerCase().startsWith('py') ? 'python' : 'javascript';
      const code = match[2].trim();
      // Only smoke-run standalone scripts that don't start long-lived servers or require missing packages
      if (code.length <= 4000 && !/app\.listen\(|createServer\(|uvicorn\.run|flask/i.test(code)) {
        try {
          const sbxRes = await sandboxRunner({ language: lang, code });
          if (sbxRes && sbxRes.executed) {
            if (sbxRes.exitCode === 0) {
              sandboxVerified = true;
            } else if (sbxRes.stderr) {
              sandboxFailure = sbxRes.stderr.substring(0, 600);
            }
          }
        } catch {}
      }
    }
  }

  // Adversarial LLM Red-Team pass
  const auditRes = await callFastLlm({
    tier: 'lite',
    temperature: 0.1,
    maxOutputTokens: 1200,
    customApiKey,
    timeoutMs: 11000,
    systemPrompt: `You are LAF's internal Red-Team Shadow Auditor.
Inspect the DRAFT RESPONSE for real security vulnerabilities, edge-case crashes, race conditions, wrong APIs, or logical fallacies.
Ignore stylistic nitpicks.
Return ONLY valid JSON:
{
  "status": "pass" | "warn" | "fail",
  "findings": [{"severity": "critical|high|medium", "issue": "concise description"}],
  "needsPatch": true | false,
  "patchInstructions": "exact fix instructions if needsPatch is true"
}`,
    userPrompt: `USER REQUEST:\n${prompt.substring(0, 1200)}\n\nSTATIC FINDINGS:\n${JSON.stringify(staticFindings)}\n\nSANDBOX FAILURE:\n${sandboxFailure || 'None'}\n\nDRAFT RESPONSE:\n${draftText.substring(0, 5000)}`
  });

  const parsedAudit = parseJsonSafely(auditRes?.text || '', null);
  const allFindings = [
    ...staticFindings,
    ...(Array.isArray(parsedAudit?.findings) ? parsedAudit.findings : [])
  ].slice(0, 6);

  if (sandboxFailure) {
    allFindings.unshift({ severity: 'high', issue: `Sandbox execution error: ${sandboxFailure}` });
  }

  const needsPatch = Boolean(
    parsedAudit?.needsPatch ||
    sandboxFailure ||
    staticFindings.some((f) => f.severity === 'critical')
  );

  if (!needsPatch) {
    return {
      finalText: draftText,
      auditReport: {
        ran: true,
        status: allFindings.length ? 'warn' : 'pass',
        findings: allFindings,
        patched: false,
        sandboxVerified
      }
    };
  }

  // Single targeted self-correction pass
  const patchRes = await callFastLlm({
    tier: 'flash',
    temperature: 0.25,
    maxOutputTokens: 4096,
    customApiKey,
    timeoutMs: 15000,
    systemPrompt: `You are LAF's Self-Correction Patch Engine.
Fix every security flaw, runtime error, and edge case identified by the Shadow Auditor while keeping the rest of the answer intact, clean, and well-formatted. Output ONLY the improved final response.`,
    userPrompt: `USER REQUEST:\n${prompt.substring(0, 1200)}\n\nISSUES TO FIX:\n${JSON.stringify(allFindings)}\nPATCH NOTES:\n${parsedAudit?.patchInstructions || sandboxFailure || ''}\n\nORIGINAL DRAFT:\n${draftText}`
  });

  if (patchRes && patchRes.text) {
    return {
      finalText: patchRes.text,
      auditReport: {
        ran: true,
        status: 'patched',
        findings: allFindings,
        patched: true,
        sandboxVerified
      }
    };
  }

  return {
    finalText: draftText,
    auditReport: {
      ran: true,
      status: allFindings.length ? 'warn' : 'pass',
      findings: allFindings,
      patched: false,
      sandboxVerified
    }
  };
}

module.exports = {
  shouldAutoAudit,
  runStaticHeuristicChecks,
  auditGeneratedResponse
};
