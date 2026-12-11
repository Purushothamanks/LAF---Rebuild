const axios = require('axios');

/**
 * Shared lightweight LLM invocation helper used by Knowledge Graph consolidation,
 * Cross-Domain Synthesis, Red-Team Shadow Auditor, Anticipatory Reasoning,
 * Vision Stream, and Sandbox Auto-Fix loops.
 */

function collectCandidateKeys(customApiKey = '') {
  const keys = [];
  if (customApiKey && typeof customApiKey === 'string' && customApiKey.trim()) {
    keys.push(customApiKey.trim());
  }
  [
    process.env.GEMINI_API_KEY,
    process.env.LAF_API_KEY,
    process.env.LAF_API_KEY_SECONDARY,
    process.env.LAF_API_KEYS,
    process.env.OPENAI_API_KEY,
    process.env.GROQ_API_KEY
  ].forEach((raw) => {
    if (!raw || typeof raw !== 'string') return;
    raw.split(',').map((s) => s.trim()).filter(Boolean).forEach((k) => {
      if (!keys.includes(k)) keys.push(k);
    });
  });
  return keys;
}

function getGeminiKey(candidateKeys = []) {
  return candidateKeys.find((k) => k && (k.startsWith('AQ.') || k.startsWith('AIza'))) || process.env.GEMINI_API_KEY || '';
}

function stripThinking(text = '') {
  return String(text || '')
    .replace(/<THOUGHT>[\s\S]*?<\/THOUGHT>/gi, '')
    .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
    .trim();
}

function parseJsonSafely(text = '', fallback = null) {
  if (!text || typeof text !== 'string') return fallback;
  const cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try { return JSON.parse(objMatch[0]); } catch {}
    }
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try { return JSON.parse(arrMatch[0]); } catch {}
    }
    return fallback;
  }
}

async function callFastLlm({
  systemPrompt = '',
  userPrompt = '',
  customApiKey = '',
  tier = 'lite', // 'lite' | 'flash' | 'deep' | 'vision'
  temperature = 0.35,
  maxOutputTokens = 2048,
  inlineImages = [],
  timeoutMs = 15000
}) {
  const candidateKeys = collectCandidateKeys(customApiKey);
  const geminiKey = getGeminiKey(candidateKeys);

  const modelPools = {
    lite: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'],
    flash: ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'],
    deep: ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-flash-latest'],
    vision: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest']
  };
  const models = modelPools[tier] || modelPools.lite;

  if (geminiKey) {
    const parts = [];
    if (Array.isArray(inlineImages)) {
      inlineImages.forEach((img) => {
        if (!img || !img.data) return;
        const cleanData = String(img.data).replace(/^data:[^;]+;base64,/, '').trim();
        if (cleanData) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: cleanData
            }
          });
        }
      });
    }
    parts.push({ text: userPrompt });

    for (const model of models) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
        const res = await axios.post(
          url,
          {
            systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature, maxOutputTokens }
          },
          { timeout: timeoutMs }
        );
        const raw = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (raw && raw.trim()) {
          return { text: stripThinking(raw), model };
        }
      } catch (err) {
        // Try next candidate model silently
      }
    }
  }

  // Pollinations text fallback when no Gemini key succeeded (text-only)
  if (!inlineImages || inlineImages.length === 0) {
    try {
      const messages = [];
      if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
      messages.push({ role: 'user', content: userPrompt });
      const res = await axios.post(
        'https://text.pollinations.ai/',
        { messages, model: 'openai', temperature },
        { headers: { 'Content-Type': 'application/json' }, timeout: timeoutMs }
      );
      const raw = typeof res.data === 'string'
        ? res.data
        : (res.data?.choices?.[0]?.message?.content || '');
      if (raw && raw.trim()) {
        return { text: stripThinking(raw), model: 'pollinations-openai' };
      }
    } catch {
      // Offline / unreachable fallback handled by caller
    }
  }

  return null;
}

module.exports = {
  collectCandidateKeys,
  getGeminiKey,
  parseJsonSafely,
  callFastLlm
};
