const { callFastLlm, parseJsonSafely } = require('./llmHelper');

/**
 * True Native Multimodal Symbiosis (#1)
 * Analyzes debounced screen/camera keyframes from the user's live workspace
 * and emits concise, non-intrusive over-the-shoulder observations only when
 * actionable bugs, layout glitches, terminal errors, or direct questions appear.
 */

const userLastFrameAt = new Map();

async function analyzeLiveFrame({
  username,
  imageBase64,
  mimeType = 'image/jpeg',
  source = 'screen', // 'screen' | 'camera'
  userNote = '',
  recentObservations = [],
  customApiKey = ''
}) {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return { status: 'error', observation: null, error: 'Missing image frame payload.' };
  }

  const now = Date.now();
  const lastAt = userLastFrameAt.get(username) || 0;
  if (now - lastAt < 1800) {
    return { status: 'throttled', observation: null, retryAfterMs: 1800 - (now - lastAt) };
  }
  userLastFrameAt.set(username, now);

  const recentSummary = Array.isArray(recentObservations) && recentObservations.length > 0
    ? recentObservations.slice(-3).map((o, i) => `${i + 1}. ${o}`).join('\n')
    : 'None';

  const result = await callFastLlm({
    tier: 'vision',
    temperature: 0.25,
    maxOutputTokens: 500,
    customApiKey,
    timeoutMs: 12000,
    inlineImages: [{ data: imageBase64, mimeType }],
    systemPrompt: `You are LAF Live Symbiosis Co-Pilot watching the user's ${source} feed over their shoulder.
Be concise, high-signal, and respectful of focus:
- Only flag an observation if you spot a visible bug, syntax/runtime error, broken UI layout, terminal failure, security exposure, or if the user asked a direct note.
- Do NOT repeat observations already listed in RECENT OBSERVATIONS.
- If everything looks normal and no intervention is needed, return {"status":"watching","severity":"none","observation":null}.
Return ONLY valid JSON:
{"status":"alert"|"watching","severity":"none"|"tip"|"bug"|"warning","title":"short 4-7 word headline","observation":"1-2 concise sentences with exact fix or null"}`,
    userPrompt: `SOURCE: ${source}\nUSER NOTE: ${userNote || 'None'}\nRECENT OBSERVATIONS:\n${recentSummary}`
  });

  if (!result || !result.text) {
    return {
      status: 'watching',
      severity: 'none',
      title: 'Vision Offline',
      observation: null,
      provider: 'offline-fallback'
    };
  }

  const parsed = parseJsonSafely(result.text, null);
  if (parsed && typeof parsed === 'object') {
    return {
      status: parsed.observation ? (parsed.status || 'alert') : 'watching',
      severity: parsed.severity || 'none',
      title: parsed.title || '',
      observation: parsed.observation || null,
      provider: result.model,
      timestamp: new Date().toISOString()
    };
  }

  return {
    status: 'alert',
    severity: 'tip',
    title: 'Live Observation',
    observation: result.text.substring(0, 320),
    provider: result.model,
    timestamp: new Date().toISOString()
  };
}

module.exports = {
  analyzeLiveFrame
};
