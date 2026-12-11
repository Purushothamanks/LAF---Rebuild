/**
 * Emotional Intelligence & Nuance Calibration Engine (#5)
 * Infers observable workflow state from client telemetry and prompt structure,
 * calibrating LAF's response style, conciseness, and temperature while respecting
 * explicit manual overrides.
 */

const STATES = {
  URGENT_DEBUG: 'urgent_debug',
  STRESSED: 'stressed',
  EXPLORATORY_FLOW: 'exploratory_flow',
  DEEP_DESIGN: 'deep_design',
  STANDARD: 'standard'
};

const PROFILES = {
  [STATES.URGENT_DEBUG]: {
    label: 'Urgent Debug',
    temperature: 0.25,
    systemDirective: `[NUANCE CALIBRATION: URGENT DEBUG]
The user is actively debugging or under time pressure.
- Lead immediately with the exact root cause and working fix/code.
- Skip preamble, caveats, and long theory unless asked.
- Use crisp bullet points and verifiable commands.`
  },
  [STATES.STRESSED]: {
    label: 'Calm & Action-Oriented',
    temperature: 0.3,
    systemDirective: `[NUANCE CALIBRATION: FOCUSED SUPPORT]
The user has repeated errors or high friction.
- Be calm, direct, and grounding—no fluff or blame.
- Give at most 3 concrete, ordered next steps to get unstuck immediately.`
  },
  [STATES.EXPLORATORY_FLOW]: {
    label: 'Creative / Lateral Flow',
    temperature: 0.78,
    systemDirective: `[NUANCE CALIBRATION: EXPLORATORY FLOW]
The user is in creative or strategic ideation mode.
- Offer expansive, lateral connections, unexpected angles, and concrete prototypes.
- Highlight interesting trade-offs and spark next directions.`
  },
  [STATES.DEEP_DESIGN]: {
    label: 'Deep Architecture',
    temperature: 0.4,
    systemDirective: `[NUANCE CALIBRATION: DEEP ARCHITECTURAL DESIGN]
The user is designing complex systems or evaluating trade-offs.
- Cover system boundaries, failure modes, security, scaling limits, and data schemas rigorously.`
  },
  [STATES.STANDARD]: {
    label: 'Balanced',
    temperature: 0.55,
    systemDirective: ''
  }
};

function calibrateNuance({ prompt = '', telemetry = {} } = {}) {
  const p = String(prompt || '').trim();
  const lower = p.toLowerCase();
  const manual = telemetry?.manualMode && telemetry.manualMode !== 'auto'
    ? String(telemetry.manualMode).toLowerCase()
    : null;

  const manualMap = {
    urgent: STATES.URGENT_DEBUG,
    stressed: STATES.STRESSED,
    creative: STATES.EXPLORATORY_FLOW,
    deep: STATES.DEEP_DESIGN,
    standard: STATES.STANDARD
  };

  if (manual && manualMap[manual]) {
    const state = manualMap[manual];
    return { state, manualOverride: true, ...PROFILES[state] };
  }

  const errorPasteStreak = Number(telemetry?.errorPasteStreak || 0);
  const retryCount = Number(telemetry?.retryCount || 0);
  const editBursts = Number(telemetry?.editBursts || 0);
  const hasStackTrace = /(traceback|exception|typeerror|referenceerror|syntaxerror|enoent|econnrefused|at line \d+|exit code [1-9])/i.test(p);
  const hasUrgencyCue = /\b(urgent|asap|broken|crash|crashing|stuck|not working|fails|failing|help!|production down|still broken)\b/i.test(lower);
  const hasCreativeCue = /\b(brainstorm|imagine|invent|what if|startup idea|creative|novel|cross-domain|explore|possibilities)\b/i.test(lower);
  const hasDeepDesignCue = /\b(architecture|schema|distributed|scaling|throughput|concurrency|security model|trade-off|rfc|migration)\b/i.test(lower);

  let state = STATES.STANDARD;
  if (errorPasteStreak >= 2 || retryCount >= 2 || (hasStackTrace && hasUrgencyCue)) {
    state = STATES.STRESSED;
  } else if (hasStackTrace || hasUrgencyCue || (editBursts >= 5 && p.length < 220)) {
    state = STATES.URGENT_DEBUG;
  } else if (hasCreativeCue) {
    state = STATES.EXPLORATORY_FLOW;
  } else if (hasDeepDesignCue || p.length > 500) {
    state = STATES.DEEP_DESIGN;
  }

  return {
    state,
    manualOverride: false,
    signals: {
      hasStackTrace,
      hasUrgencyCue,
      errorPasteStreak,
      retryCount
    },
    ...PROFILES[state]
  };
}

module.exports = {
  STATES,
  calibrateNuance
};
