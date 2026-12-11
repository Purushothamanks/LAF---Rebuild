const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  upsertKnowledgeBatch,
  getFullGraph,
  queryRelevantGraph,
  deleteGraphNode,
  clearUserGraph
} = require('../services/knowledgeGraph');
const { calibrateNuance, STATES } = require('../services/nuanceEngine');
const { runInSandbox, checkStaticSecurity, getCapabilities } = require('../services/sandboxEngine');
const { runStaticHeuristicChecks, auditGeneratedResponse } = require('../services/redTeamAuditor');
const { runAnticipatoryCheck, dismissProactiveInsight, getProactiveInsights } = require('../services/anticipatoryEngine');
const { resolveSafeWorkspacePath, proposeAction, rejectAction, listActions } = require('../services/agencyEngine');

const TEST_USER_A = `__test_user_a_${Date.now()}`;
const TEST_USER_B = `__test_user_b_${Date.now()}`;

test('1. Knowledge Graph (#6): isolated per-user storage, temporal superseding, query & cleanup', async () => {
  await upsertKnowledgeBatch(TEST_USER_A, {
    nodes: [
      { kind: 'project', label: 'LAF-Rebuild', summary: 'E2EE multimodal AI platform', confidence: 0.95 },
      { kind: 'decision', label: 'JSON Store', summary: 'Initial prototype persistence', confidence: 0.8 },
      { kind: 'decision', label: 'SQLite Graph', summary: 'Upgraded temporal graph persistence', supersedes: 'JSON Store', confidence: 0.95 }
    ],
    edges: [
      { from: 'LAF-Rebuild', relation: 'USES', to: 'SQLite Graph', rationale: 'Temporal memory evolution' }
    ]
  });

  const graphA = await getFullGraph(TEST_USER_A, { includeSuperseded: true });
  const graphB = await getFullGraph(TEST_USER_B, { includeSuperseded: true });

  assert.equal(graphB.nodes.length, 0, 'User B must not see User A graph nodes');
  assert.ok(graphA.nodes.length >= 3);

  const oldDecision = graphA.nodes.find((n) => n.label === 'JSON Store');
  const newDecision = graphA.nodes.find((n) => n.label === 'SQLite Graph');
  assert.ok(oldDecision.validTo, 'Superseded node must have validTo timestamp set');
  assert.equal(newDecision.validTo, null, 'Active decision must have null validTo');

  const queried = await queryRelevantGraph(TEST_USER_A, 'SQLite persistence', 5);
  assert.ok(queried.formatted.includes('SQLite Graph'));

  const deleted = await deleteGraphNode(TEST_USER_A, oldDecision.id);
  assert.equal(deleted, true);
  await clearUserGraph(TEST_USER_A);
});

test('2. Nuance Calibration (#5): telemetry state detection and manual override', () => {
  const urgent = calibrateNuance({
    prompt: 'TypeError: Cannot read properties of undefined at line 42',
    telemetry: {}
  });
  assert.equal(urgent.state, STATES.URGENT_DEBUG);

  const stressed = calibrateNuance({
    prompt: 'still broken!',
    telemetry: { errorPasteStreak: 3, retryCount: 2 }
  });
  assert.equal(stressed.state, STATES.STRESSED);

  const creative = calibrateNuance({
    prompt: 'Brainstorm a novel cross-domain startup idea combining fluid dynamics and biology',
    telemetry: {}
  });
  assert.equal(creative.state, STATES.EXPLORATORY_FLOW);

  const manual = calibrateNuance({
    prompt: 'hi',
    telemetry: { manualMode: 'deep' }
  });
  assert.equal(manual.state, STATES.DEEP_DESIGN);
  assert.equal(manual.manualOverride, true);
});

test('3. Sandbox Engine (#2): Node.js & Python execution, security guard, and timeout enforcement', async () => {
  const caps = getCapabilities();
  assert.ok(caps.node);

  // Safe Node.js execution
  const jsRes = await runInSandbox({
    language: 'javascript',
    code: 'console.log(JSON.stringify({ sum: 21 + 21 }));',
    allowLocal: true
  });
  assert.equal(jsRes.executed, true);
  assert.equal(jsRes.exitCode, 0);
  assert.match(jsRes.stdout, /"sum":42/);

  // Safe Python execution (if python is available)
  if (caps.python) {
    const pyRes = await runInSandbox({
      language: 'python',
      code: 'print("PY_OK", sum([10, 20, 12]))',
      allowLocal: true
    });
    assert.equal(pyRes.executed, true);
    assert.equal(pyRes.exitCode, 0);
    assert.match(pyRes.stdout, /PY_OK 42/);
  }

  // Static security policy blocks process.env and child_process
  assert.ok(checkStaticSecurity('javascript', 'console.log(process.env.JWT_SECRET)'));
  assert.ok(checkStaticSecurity('python', 'import subprocess\nsubprocess.run(["whoami"])'));

  const blocked = await runInSandbox({
    language: 'javascript',
    code: 'console.log(process.env)',
    allowLocal: true
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.executed, false);

  // Timeout enforcement
  const timedOutRes = await runInSandbox({
    language: 'javascript',
    code: 'while (true) {}',
    timeoutMs: 1000,
    allowLocal: true
  });
  assert.equal(timedOutRes.timedOut, true);
  assert.equal(timedOutRes.exitCode, 124);
});

test('4. Red-Team Shadow Auditor (#7): static vulnerability checks and sandbox verification', async () => {
  const findings = runStaticHeuristicChecks('element.innerHTML = userInput; const q = `SELECT * FROM users WHERE id = ${id}`;');
  assert.ok(findings.length >= 2);
  assert.ok(findings.some((f) => f.severity === 'critical'));

  const cleanAudit = await auditGeneratedResponse({
    prompt: 'Write a quick JS math helper',
    draftText: '```javascript\nconsole.log(2 + 2);\n```',
    forceAudit: true,
    sandboxRunner: (req) => runInSandbox({ ...req, allowLocal: true })
  });
  assert.equal(cleanAudit.auditReport.ran, true);
  assert.equal(cleanAudit.auditReport.sandboxVerified, true);
});

test('5. Anticipatory Reasoning (#3): bottleneck detection & dismiss lifecycle', async () => {
  const created = await runAnticipatoryCheck({
    username: TEST_USER_A,
    recentPrompt: 'We plan to scale SQLite to 10,000 concurrent writes across multiple instances.',
    assistantText: 'Using SQLite per user...',
    includeWorkspace: false
  });
  assert.ok(created.length >= 1);
  const active = getProactiveInsights(TEST_USER_A).filter((i) => !i.dismissed);
  assert.ok(active.length >= 1);

  const dismissed = dismissProactiveInsight(TEST_USER_A, active[0].id);
  assert.equal(dismissed, true);
});

test('6. Bounded Agency (#8): workspace jail blocks secrets/traversal, Tier 1 executes, Tier 3 queues HITL', async () => {
  assert.throws(() => resolveSafeWorkspacePath('../outside.txt'), /escapes/);
  assert.throws(() => resolveSafeWorkspacePath('.env'), /blocked/);
  assert.throws(() => resolveSafeWorkspacePath('Final-Pro-Key.pem'), /blocked/);

  const t1 = await proposeAction({
    username: TEST_USER_A,
    actionType: 'health_check',
    autoRunSafe: true
  });
  assert.equal(t1.tier, 1);
  assert.equal(t1.status, 'executed');

  const t3 = await proposeAction({
    username: TEST_USER_A,
    actionType: 'git_commit',
    params: { message: 'Test pending HITL commit' },
    autoRunSafe: true
  });
  assert.equal(t3.tier, 3);
  assert.equal(t3.status, 'pending', 'Tier 3 actions must NEVER auto-execute');

  const rejected = await rejectAction(TEST_USER_A, t3.id);
  assert.equal(rejected, true);

  const history = await listActions(TEST_USER_A, 10);
  assert.ok(history.length >= 2);
});
