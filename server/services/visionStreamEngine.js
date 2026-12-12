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
  question = '',
  recentObservations = [],
  customApiKey = ''
}) {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return { status: 'error', observation: null, error: 'Missing image frame payload.' };
  }

  const trimmedQuestion = String(question || '').trim();
  const hasQuestion = trimmedQuestion.length > 0;

  if (!hasQuestion) {
    const now = Date.now();
    const lastAt = userLastFrameAt.get(username) || 0;
    if (now - lastAt < 1800) {
      return { status: 'throttled', observation: null, retryAfterMs: 1800 - (now - lastAt) };
    }
    userLastFrameAt.set(username, now);
  }

  const recentSummary = Array.isArray(recentObservations) && recentObservations.length > 0
    ? recentObservations.slice(-3).map((o, i) => `${i + 1}. ${o}`).join('\n')
    : 'None';

  const systemPrompt = hasQuestion
    ? `You are LAF Live Co-Pilot looking at the user's live ${source}.
Answer the user's question directly, accurately, and concisely based on what is currently visible on the ${source}.
- Give a clear, practical answer (2-5 sentences, or exact fix/steps if debugging).
- Always provide a helpful answer in "observation" (never return null when the user asked a question).
Return ONLY valid JSON:
{"status":"answer","severity":"tip"|"bug"|"warning","title":"short 3-6 word answer headline","observation":"direct helpful answer referencing what is visible on screen"}`
    : `You are LAF Live Symbiosis Co-Pilot watching the user's ${source} feed over their shoulder.
Be concise, high-signal, and respectful of focus:
- Only flag an observation if you spot a visible bug, syntax/runtime error, broken UI layout, terminal failure, security exposure, or if the user asked a direct note.
- Do NOT repeat observations already listed in RECENT OBSERVATIONS.
- If everything looks normal and no intervention is needed, return {"status":"watching","severity":"none","observation":null}.
Return ONLY valid JSON:
{"status":"alert"|"watching","severity":"none"|"tip"|"bug"|"warning","title":"short 4-7 word headline","observation":"1-2 concise sentences with exact fix or null"}`;

  const userPrompt = hasQuestion
    ? `USER QUESTION: ${trimmedQuestion}\nSOURCE: ${source}\nFOCUS HINT: ${userNote || 'None'}\nRECENT CONTEXT:\n${recentSummary}`
    : `SOURCE: ${source}\nUSER NOTE: ${userNote || 'None'}\nRECENT OBSERVATIONS:\n${recentSummary}`;

  const result = await callFastLlm({
    tier: 'vision',
    temperature: hasQuestion ? 0.3 : 0.25,
    maxOutputTokens: hasQuestion ? 800 : 500,
    customApiKey,
    timeoutMs: 14000,
    inlineImages: [{ data: imageBase64, mimeType }],
    systemPrompt,
    userPrompt
  });

  if (!result || !result.text) {
    if (hasQuestion) {
      return {
        status: 'error',
        severity: 'warning',
        title: 'Vision Unavailable',
        observation: 'Could not reach Vision AI right now. Please try again in a moment.',
        provider: 'offline-fallback'
      };
    }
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
    const obs = parsed.observation || (hasQuestion ? result.text.substring(0, 500) : null);
    return {
      status: hasQuestion ? 'answer' : (obs ? (parsed.status || 'alert') : 'watching'),
      severity: parsed.severity || (hasQuestion ? 'tip' : 'none'),
      title: parsed.title || (hasQuestion ? 'Live Answer' : ''),
      observation: obs,
      provider: result.model,
      timestamp: new Date().toISOString()
    };
  }

  return {
    status: hasQuestion ? 'answer' : 'alert',
    severity: 'tip',
    title: hasQuestion ? 'Live Answer' : 'Live Observation',
    observation: result.text.substring(0, hasQuestion ? 500 : 320),
    provider: result.model,
    timestamp: new Date().toISOString()
  };
}

module.exports = {
  analyzeLiveFrame
};
