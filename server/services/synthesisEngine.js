const { callFastLlm, parseJsonSafely } = require('./llmHelper');

/**
 * Cross-Domain "Synthesis" Engine (#4)
 * Executes a 4-stage trans-disciplinary cognitive pipeline:
 *  1. First-Principles Decomposition
 *  2. Orthogonal Domain Analogy Mapping
 *  3. Feasibility & Reality Constraint Filter
 *  4. Actionable Technical / Business Blueprint Synthesis
 */

async function runCrossDomainSynthesis({ prompt = '', graphContext = '', customApiKey = '' }) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) return null;

  // Stage 1 + 2: First-principles extraction and orthogonal domain mapping
  const stage1 = await callFastLlm({
    tier: 'flash',
    temperature: 0.7,
    maxOutputTokens: 1400,
    customApiKey,
    timeoutMs: 14000,
    systemPrompt: `You are LAF's Trans-Disciplinary Polymath Synthesizer (Stage 1 & 2).
Deconstruct the user's challenge into first principles, then map its structural dynamics onto 2-3 orthogonal domains (e.g., biology, fluid dynamics, thermodynamics, game theory, control systems, economics).
Return ONLY valid JSON:
{
  "firstPrinciples": ["core invariant 1", "core invariant 2"],
  "constraints": ["hard constraint 1", "hard constraint 2"],
  "domainAnalogies": [
    {"domain": "Domain Name", "mechanism": "Exact mechanism/equation/pattern", "transferableInsight": "How it solves the problem"}
  ]
}`,
    userPrompt: `CHALLENGE:\n${cleanPrompt}\n${graphContext || ''}`
  });

  const stage1Data = parseJsonSafely(stage1?.text || '', {
    firstPrinciples: ['Decompose problem into core state transitions, bottlenecks, and feedback loops'],
    constraints: ['Latency, energy/cost efficiency, and empirical measurability'],
    domainAnalogies: [
      {
        domain: 'Control Theory & Cybernetics',
        mechanism: 'Closed-loop PID feedback & damping',
        transferableInsight: 'Stabilize noisy inputs with proportional-derivative correction before scaling.'
      },
      {
        domain: 'Biological Morphogenesis',
        mechanism: 'Local signaling gradients forming global structure',
        transferableInsight: 'Replace central bottlenecks with local rule-based coordination.'
      }
    ]
  });

  // Stage 3 + 4: Reality critique & actionable synthesis
  const stage2 = await callFastLlm({
    tier: 'deep',
    temperature: 0.5,
    maxOutputTokens: 2800,
    customApiKey,
    timeoutMs: 18000,
    systemPrompt: `You are LAF's Polymath Synthesis Architect (Stage 3 & 4).
Take the first-principles invariants and cross-domain analogies below, ruthlessly filter out hand-waving or physically/economically unviable analogies, and synthesize a concrete, original, execution-ready architecture or venture blueprint.
Structure your output cleanly in Markdown with:
1. ## First-Principles Core
2. ## Cross-Domain Synthesis Matrix (table or structured mapping)
3. ## Feasibility & Constraint Audit (what breaks and how to bound it)
4. ## Concrete Architecture / Execution Blueprint (actionable model, code/math/business mechanics)`,
    userPrompt: `ORIGINAL REQUEST:\n${cleanPrompt}\n\nSTAGE 1-2 SYNTHESIS DATA:\n${JSON.stringify(stage1Data, null, 2)}\n${graphContext || ''}`
  });

  if (stage2 && stage2.text) {
    return {
      text: stage2.text,
      provider: `LAF Polymath Synthesis (${stage2.model})`,
      synthesisTrace: {
        firstPrinciples: stage1Data.firstPrinciples || [],
        constraints: stage1Data.constraints || [],
        domainAnalogies: stage1Data.domainAnalogies || []
      }
    };
  }

  return null;
}

module.exports = {
  runCrossDomainSynthesis
};
