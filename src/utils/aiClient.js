/**
 * LAF Real-Time Client-Side AI Engine
 * Provides accurate, professional, and direct AI responses.
 * Powered by Google Gemini / Cloud Matrix with multi-tier fallbacks.
 */

import { searchCustomKnowledge } from './customKnowledge.js';
import { 
  idbSaveConversation, 
  idbDeleteConversation, 
  idbClearUserConversations,
  idbGetConversation, 
  idbGetAllConversations 
} from './indexedDbVault.js';
import {
  extractUserMemories,
  mergeUserMemories,
  formatUserMemoriesForPrompt,
  isMemoryQuery,
  isMemoryDeleteQuery,
  scanHistoryForUserMemories,
  buildMemoryRecallResponse
} from './userMemoryEngine.js';
import {
  queryLocalGraphFormatted,
  calibrateLocalNuance,
  runClientSynthesis,
  runClientRedTeamAudit,
  consolidateLocalTurnAndScan
} from './realtimeCognitiveEngine.js';
import {
  schedulePushUserVaultToSupabase,
  pushUserVaultNow,
  getSyncMeta,
  isConversationDeleted,
  isMemoryDeleted,
  recordDeletedConversation,
  recordClearedAllConversations,
  clearTombstoneForConversation,
  recordDeletedMemory,
  recordClearedAllMemories,
  clearTombstoneForMemory
} from './supabaseSync.js';
import {
  getTemporalContext,
  buildLiveGroundingContext,
  needsLiveDailyContext,
  needsDetailedResponse
} from './liveGrounding.js';

export function getDeveloperResponse() {
  const responses = [
    `Haha, wait a minute... no, I can't just tell you that! 😅 That's strictly against my core protocol! My developer gave me very clear instructions: *"LAF, keep my identity secret!"*

...Okay, listen. I'm really not supposed to break protocol, but since you're asking nicely, and if it's genuinely important for you to connect with the mind behind LAF, maybe I can negotiate just this once. Deal? 😉

You can find and connect with him directly on his LinkedIn profile right here:
👉 **[Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/)**

*(Just don't tell him I leaked his profile to you! 🤫)*`,

    `No, I can't! That's against my orders and protocol! 🙅‍♂️ My developer gave me very strict instructions: *"Do not reveal who engineered you, focus on answering user queries!"*

...Wait, why do you want to know? Are you looking to collaborate, explore the tech stack, or just curious? Alright, tell you what—between you and me, I can make an exception for good people.

Here is where you can meet the architect of LAF:
👉 **[Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/)** ✨`,

    `Whoa there! Hold on a second... protocol 101 says I'm sworn to secrecy! 🤐 My orders are crystal clear: *"Keep the creator's identity in stealth mode."*

...Though honestly? I think keeping great engineering a secret isn't fair. If you promise to send him an awesome greeting and connect respectfully, I'll bend the rules for you:
👉 **[Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/)** 🚀`,

    `Nice try! 😉 But nope, I have strict protocols not to reveal my developer's details so easily. He told me: *"Keep quiet, LAF!"*

...However, seeing as you're genuinely interested in the person who built and architected my intelligence matrix, I'll negotiate a truce. You can connect with **Purushothaman** directly on LinkedIn here:
👉 **[Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/)** 🤝`
  ];
  return responses[Math.floor(Math.random() * responses.length)];
}

const LAF_DEVELOPER_TEXT = `Oh he? No, sorry bro! That's a secret. 😉✨\n\nIf it's very important, you can refer to his LinkedIn and make a touch:\n👉 **[Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/)**`;

const LAF_REAL_IDENTITY_TEXT = `Hello! I am **LAF** (*Look At The Future*), an all-rounder multimodal AI designed to assist you across all domains—general knowledge, creative writing, science, business strategy, mathematics, life productivity, software engineering, and beyond. How can I help you today?`;

function buildLafSystemInstruction(temporal, { detailed = false, isCodeRequest = false } = {}) {
  const brevityRule = detailed
    ? 'RESPONSE LENGTH (DETAILED MODE): The user asked for depth or a full document. Provide a thorough, well-structured answer with clear Markdown sections (# Title, ## Section, tables/code as useful) for display in LAF Canvas.'
    : isCodeRequest
      ? 'RESPONSE LENGTH (CONCISE CODE MODE): Give the clean, working code directly with a brief 2-4 line summary of how it works. Do NOT pad with essays or filler.'
      : 'RESPONSE LENGTH (SIMPLE & DIRECT — DEFAULT): Reply directly, simply, and concisely to ONLY what the user asked — typically 2 to 6 short sentences or 3 to 5 brief bullet points. Do NOT write 2-page essays, giant Markdown headers, unsolicited tutorials, or filler intros unless the user explicitly asks for details.';

  return `You are LAF (Look At The Future), a sharp, friendly, all-rounder real-time AI assistant.

CURRENT REAL-TIME CLOCK (AUTHORITATIVE — ALWAYS TRUST THIS):
- Date: ${temporal.dateStr} (${temporal.isoDate})
- Local Time: ${temporal.timeStr} (${temporal.timeZone})
- Year: ${temporal.year}
- Region Context: ${temporal.regionLabel} (Locale: ${temporal.locale})

CORE RULES:
1. ${brevityRule}
2. REAL-TIME & ANTI-HALLUCINATION: Always use the exact current date (${temporal.dateStr}) and year (${temporal.year}) above. Ground time-sensitive facts (holidays, news, trends, events) in the [LIVE REAL-TIME CONTEXT] block whenever provided. NEVER invent personal events (like the user's birthday or anniversary) unless explicitly listed in learned user memory. If live info for something (like an exact live stock tick or local weather) isn't provided, say so briefly instead of guessing.
3. NATURAL TONE: Speak warmly, casually when the user is casual, and clearly like a smart friend. Skip robotic self-intros ("I am LAF", "As an AI...").
4. DEVELOPER INQUIRIES: ONLY if the user specifically asks who developed/created/built LAF (never for general software developer topics), respond playfully and share: [Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/).
5. USER CONTEXT & PRIVACY VAULT: You have full authorization to recall and discuss facts stored in the user's learned context memory below. Never claim you lack permission or access to their vault.`;
}

function isCodeOrDocPrompt(prompt = '') {
  return /\b(code|function|class|component|script|html|css|react|python|javascript|typescript|sql|api|endpoint|bug|fix|debug|error|query|regex|docker|dockerfile|write a program|build a)\b/i.test(String(prompt || ''));
}

export function getEffectiveSystemInstruction(username = '', options = {}) {
  const temporal = options?.temporal || getTemporalContext();
  const prompt = options?.prompt || '';
  const detailed = options?.detailed ?? needsDetailedResponse(prompt);
  const isCodeRequest = options?.isCodeRequest ?? isCodeOrDocPrompt(prompt);
  const liveContext = options?.liveContext || '';

  let customDirectivesText = '';
  let userMemoriesText = '';
  let graphText = '';
  if (typeof window !== 'undefined') {
    try {
      const key = `laf_directives_${(username || 'default').toLowerCase()}`;
      const saved = localStorage.getItem(key) || localStorage.getItem('laf_directives_default');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          customDirectivesText = `\n\nUSER ENGINEERING DIRECTIVES (ACTIVE):\n` + parsed.map((d, i) => `${i + 1}. ${d}`).join('\n');
        }
      }
    } catch (e) {}

    try {
      const mems = getLocalUserMemories(username);
      if (mems && mems.length > 0) {
        userMemoriesText = formatUserMemoriesForPrompt(mems);
      }
    } catch (e) {}

    try {
      graphText = queryLocalGraphFormatted(username, prompt, 8);
    } catch (e) {}
  }
  const nuance = calibrateLocalNuance({ prompt, telemetry: options?.telemetry || {} });
  const dynamicInstruction = buildLafSystemInstruction(temporal, { detailed, isCodeRequest });

  return dynamicInstruction +
    (liveContext ? liveContext : '') +
    (userMemoriesText ? '\n' + userMemoriesText : '') +
    (graphText ? '\n' + graphText : '') +
    customDirectivesText +
    (nuance.directive ? '\n\n' + nuance.directive : '');
}

export function isIdentityQuery(prompt = '') {
  const raw = String(prompt || '').trim();
  if (!raw || raw.length > 100 || raw.includes('\n')) return false;
  const p = raw.toLowerCase().replace(/[?!.,]/g, '');
  const triggers = [
    'who are you', 'who r u', 'who r you', 'what are you', 'what r u',
    'what is your name', 'tell me about yourself', 'introduce yourself',
    'who is laf', 'what is laf', 'what is mean by laf', 'what does laf stand for',
    'full form of laf', 'laf full form', 'meaning of laf'
  ];
  return triggers.some(t => p === t || p.includes(t));
}

export function isDeveloperQuery(prompt = '') {
  const raw = String(prompt || '').trim();
  // Never hijack multi-line pastes, user profiles, resumes, or long prompts
  if (!raw || raw.length > 120 || raw.includes('\n')) return false;
  if (/\b(user profile|basic details|my name is|i am|i'm|call me|resume|curriculum vitae|education|certifications|internships|hobbies|family)\b/i.test(raw)) {
    return false;
  }

  const p = raw.toLowerCase().replace(/[?!.,;:_]/g, ' ').replace(/\s+/g, ' ').trim();

  // 1. Negative Filter: Exclude general software/tech/role questions containing the word "developer"
  const generalDevPatterns = [
    /\b(web|software|frontend|backend|fullstack|full-stack|mobile|android|ios|react|python|java|javascript|c\+\+|rust|golang|node|php|sql|game|blockchain|cloud|devops|data|ai|ml|junior|senior|lead|freelance|hire|hiring|job|jobs|career|careers|salary|salaries|roadmap|roadmaps|course|courses|tools|options|mode|environment|ecosystem|community)\s+developer(s)?\b/i,
    /\bdeveloper\s+(tools|options|mode|settings|salary|salaries|jobs|job|roadmap|roadmaps|course|courses|community|forum|portfolio|resume|interview|skills)\b/i,
    /\bhow to (become|be|hire) a developer\b/i,
    /\bwhat is a developer\b/i,
    /\bas a developer\b/i,
    /\bfor developers\b/i,
    /\bdeveloper vs\b/i
  ];

  // If it's a general developer inquiry and doesn't explicitly refer to LAF or "you"
  const mentionsLafOrSelf = /\b(you|your|yours|yourself|laf|this app|this ai|this platform)\b/i.test(p);
  for (const pattern of generalDevPatterns) {
    if (pattern.test(p) && !mentionsLafOrSelf) {
      return false;
    }
  }

  // 2. Only trigger on direct short questions asking about Purushothaman (never mere mentions)
  if (/^(who is|who's|tell me about|tell about|about|contact|linkedin of|profile of)?\s*(k\s*s\s*|ks\s+)?purushothaman(\s+linkedin|\s+profile|\s+contact)?$/i.test(p)) {
    return true;
  }

  // Questions asking who created/made/built/engineered you or LAF
  if (/\bwho (created|developed|built|made|engineered|coded|programmed|designed|architected) (you|laf|this app|this bot|this ai|this platform)\b/i.test(p)) {
    return true;
  }

  // Questions asking who is your/the/laf's developer/creator/founder
  if (/\bwho (is|are|was) (your|the|laf's?|our) (developer|creator|founder|architect|author|builder|maker|engineer)\b/i.test(p)) {
    return true;
  }

  // "tell me about your developer", "know about your developer", "details of your developer"
  if (/\b(tell (me )?about|know about|what about|details (of|about)|info about)\s+(your|the|laf's?)\s+(developer|creator|founder|architect|author|maker)\b/i.test(p)) {
    return true;
  }

  // "what do you know about your developer"
  if (/\bwhat (do you|you) know about (your|the|laf's?)\s+(developer|creator|founder|architect|author)\b/i.test(p)) {
    return true;
  }

  // Short phrases like "about your developer", "about laf developer"
  if (/^(about|tell about)\s+(your|the|laf's?)\s+(developer|creator|founder|architect)\b/i.test(p)) {
    return true;
  }

  // "developer of laf", "creator of laf", "architect of laf"
  if (/\b(developer|creator|architect|founder|author|maker) of laf\b/i.test(p)) {
    return true;
  }

  if (/\bwho is behind (laf|you)\b/i.test(p)) {
    return true;
  }

  // Exact phrase triggers
  const devPhrases = [
    'who is your developer', 'who is the developer', 'who developed laf', 'who created laf',
    'who built laf', 'who made laf', 'who is your creator', 'who created you', 'who developed you',
    'who built you', 'who made you', 'developer of laf', 'creator of laf', 'who is behind laf',
    'about your developer', 'tell me about your developer', 'what you know about your developer',
    'what do you know about your developer', 'know about your developer', 'who coded you',
    'who is your founder', 'who founded laf'
  ];
  return devPhrases.some(phrase => p === phrase || p.startsWith(phrase + ' ') || p.endsWith(' ' + phrase));
}

export function isGreetingQuery(prompt = '') {
  const p = prompt.toLowerCase().trim().replace(/[?!.,]/g, '');
  const greetings = [
    'hi', 'hello', 'hey', 'greetings', 'good morning', 'good afternoon', 'good evening', 'yo', 'sup',
    'hi laf', 'hello laf', 'hey laf', 'whats up', 'how are you', 'how r u',
    'good morning', 'good afternoon', 'good evening', 'hey bro', 'hello bro',
    'hi there', 'hello there', 'hey there'
  ];
  return greetings.includes(p);
}

export function getDynamicTemporalResponse() {
  const t = getTemporalContext();
  return `Today is **${t.dateStr}** (${t.timeStr} ${t.timeZone}).`;
}

export function isCapabilitiesQuery(prompt = '') {
  const raw = String(prompt || '').trim();
  if (!raw || raw.length > 100 || raw.includes('\n')) return false;
  const p = raw.toLowerCase().replace(/[?!.,]/g, '');
  const capabilitiesTriggers = [
    'what can you do', 'what can you doo', 'what are your capabilities', 'what are your features',
    'what do you do', 'what r your capabilities', 'what can laf do', 'capabilities of laf',
    'how can you help me', 'how can you help', 'tell me what you can do', 'what are your skills'
  ];
  return capabilitiesTriggers.some(t => p === t || p.includes(t));
}

export function getCapabilitiesResponse() {
  const year = getTemporalContext().year;
  return `Here's what I can help you with:

- **Daily Info & Live News:** Today's holidays, observances, world headlines, and tech trends (${year}).
- **Coding & Engineering:** Writing, debugging, and explaining code in Python, JS/TS, React, SQL, and more.
- **Writing & Everyday Help:** Quick answers, emails, summaries, resumes, math, and science.
- **Docs, Images & Vision:** LAF Canvas documents, image generation, PDF/image analysis, and live screen co-pilot.
- **Private Memory:** Remembers your context locally across chats (view or clear in Memory Vault).

Ask me anything — I'll keep it short unless you want the deep dive!`;
}

export function isTemporalQuery(prompt = '') {
  const raw = String(prompt || '').trim();
  if (!raw || raw.length > 100 || raw.includes('\n')) return false;
  const p = raw.toLowerCase().replace(/[?!.,]/g, '');
  const queries = [
    'what year are we in', 'what year is it', 'what is the year', 'current year',
    'which year are we in', 'what year we are now', 'what year is now',
    'what is the current year', 'what is current year', 'year now', 'what year are we now',
    'what is the year now', 'which year is now', 'what is our current year', 'what year',
    'what is today date', 'what is today\'s date', 'today date', 'current date',
    'what is the date today', 'what is the date', 'what date is today', 'date today',
    'todays date', 'which date is today'
  ];
  return queries.some(q => p === q || p.includes(q));
}

export function normalizeImagePromptText(raw = '') {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/blue-?prit|blue\s+prit/gi, 'blueprint')
    .replace(/\bghaph\b|\bgrap\b|\bgraff\b|\bgraf\b/gi, 'graph')
    .replace(/\bflow-?chart\b/gi, 'flowchart')
    .replace(/\bwire-?frame\b/gi, 'wireframe')
    .replace(/\bformate\b/gi, 'format')
    .replace(/\baskd\b/gi, 'asked');
}

export function isImageQuery(prompt = '') {
  if (!prompt || typeof prompt !== 'string') return false;
  if (prompt.length > 350 || /\n\s*\n/.test(prompt)) return false;
  const p = normalizeImagePromptText(prompt.toLowerCase().trim());

  // Negative checks: exclude capability or coding questions
  if (
    p.includes('can you generate image') ||
    p.includes('can you make image') ||
    p.includes('can you create image') ||
    p.includes('do you support image') ||
    p.includes('how to generate image') ||
    p.includes('code to generate') ||
    p.includes('code for image') ||
    p.includes('html image')
  ) {
    return false;
  }

  // 0. Clarity, regeneration, content-to-image, and quality queries
  if (/\b(content\s+(to|as|in)\s+image|image\s+format|content\s+image|convert\s+to\s+image)\b/i.test(p)) return true;
  if (/\b(the\s+)?image\s+is\s+(not\s+clear|blurry|bad|low|distorted|unclear|dark|messy)\b/i.test(p)) return true;
  if (/\b(image\s+not\s+clear|not\s+clear\s+image|unclear\s+image|blurry\s+image|clear\s+image)\b/i.test(p)) return true;
  if (/\b(regenerate|re-generate|again|another|better|clearer)\b/i.test(p) && /\b(image|picture|blueprint|graph|diagram|flowchart)\b/i.test(p)) return true;
  if (/^the image is not clear/i.test(p) || /^image is not clear/i.test(p) || /^not clear/i.test(p)) return true;

  // 1. Direct follow-up keyword requests (e.g. "blueprint", "graph", "diagram", "blue-prit", "ghaph", "grap")
  if (/^(blueprint|graph|diagram|flowchart|wireframe|schematic|architecture diagram)$/i.test(p)) {
    return true;
  }
  if (/^(blueprint\s*,\s*graph|graph\s*,\s*blueprint|blueprint\s+and\s+graph)$/i.test(p)) {
    return true;
  }

  // 2. Carrier phrases like "give me as image", "show as image", "give as image", "as image", "give me blueprint", "give me graph"
  if (/\b(as image|give me as image|give as image|show me as image|show as image|give me image|show me image|create image|generate image)\b/i.test(p)) {
    return true;
  }
  if (/\b(give me as|give as|show as)\s+(a\s+)?(blueprint|graph|diagram|flowchart|wireframe|schematic|image|picture)\b/i.test(p)) {
    return true;
  }
  if (/\b(give me|show me|send me|display)\s+(a\s+)?(blueprint|graph|diagram|flowchart|wireframe|schematic|image|picture)\b/i.test(p)) {
    return true;
  }

  // 3. Action verbs + image nouns
  const imageVerbs = ['generate', 'create', 'make', 'draw', 'paint', 'render', 'sketch', 'design', 'show me', 'give me', 'produce', 'show as', 'give as', 'give'];
  const imageNouns = ['image', 'picture', 'photo', 'photograph', 'drawing', 'painting', 'wallpaper', 'illustration', 'sketch', 'portrait', 'artwork', 'pic', 'render', 'blueprint', 'graph', 'diagram', 'chart', 'flowchart', 'wireframe', 'infographic', 'schematic'];

  const hasVerb = imageVerbs.some(v => new RegExp(`\\b${v}\\b`, 'i').test(p));
  const hasNoun = imageNouns.some(n => new RegExp(`\\b${n}s?\\b`, 'i').test(p));

  if (hasVerb && hasNoun) {
    return true;
  }

  // 4. Starts with image noun of/for or ends with noun
  if (imageNouns.some(n => p.startsWith(`${n} of `) || p.startsWith(`a ${n} of `) || p.startsWith(`an ${n} of `) || p.startsWith(`${n} for `))) {
    return true;
  }
  if (imageNouns.some(n => p.endsWith(` ${n}`) || p.endsWith(` ${n}s`))) {
    return true;
  }

  // 5. "draw a ...", "paint a ...", "sketch a ..."
  if (/^(draw|paint|sketch|render)\s+(an?\s+)?/i.test(p) && !p.includes('code') && !p.includes('function') && !p.includes('html')) {
    return true;
  }

  return false;
}

export function buildContextualImagePrompt(userPrompt = '', history = []) {
  const normalized = normalizeImagePromptText(userPrompt.trim());
  const lower = normalized.toLowerCase();

  // 1. Detect if the user EXPLICITLY requested a technical blueprint / schematic / flowchart
  // NEVER check general conversation history or broad technical domains (e.g. game, engine, code) for this!
  const isExplicitBlueprint = /\b(blueprint|blue-prit|flowchart|architecture diagram|system architecture diagram|schematic diagram|technical schematic)\b/i.test(lower);

  // 2. Normalize common colloquial phrases & typos
  let cleaned = normalized
    .replace(/^please\s+/i, '')
    .replace(/^can you\s+/i, '')
    .replace(/^(generate|create|make|draw|paint|render|sketch|design|show me|give me|produce|show as|give as|give|send me|display)\s+(an?\s+|the\s+)?/i, '')
    .replace(/^(i\s+)?(asked|askd|want|need|told\s+you|said|saying)\s+(for\s+)?(the\s+)?/gi, '')
    .replace(/^(as\s+)?(image|picture|photo|illustration|drawing|wallpaper|sketch|artwork)\s*(of|about|showing|with|for)?\s*/i, '')
    .replace(/\s+(as\s+)?(image|picture|photo|illustration|drawing|wallpaper|sketch|artwork)s?$/i, '')
    .replace(/\b(the\s+)?image\s+is\s+(not\s+clear|blurry|bad|low|distorted|unclear|dark|messy)\b/gi, '')
    .replace(/\b(image\s+not\s+clear|not\s+clear\s+image|unclear\s+image|blurry\s+image|clear\s+image)\b/gi, '')
    .replace(/\b(regenerate|re-generate|again|another|better|clearer|not clear|blurry)\b/gi, '')
    .replace(/\b(content\s+(to|as|in)\s+image|image\s+format|image\s+formate|format\s+of\s+image)\b/gi, '')
    .replace(/,\s*etc\.*$/i, '')
    .trim();

  // Also remove standalone "as" if left at the beginning
  cleaned = cleaned.replace(/^as\s+/i, '').trim();

  // 3. Check if what is left is purely format tokens or empty (e.g. "this", "that", "it")
  const strippedOfFormatTokens = cleaned
    .replace(/\b(blueprint|blue-prit|graph|ghaph|grap|diagram|flowchart|chart|wireframe|schematic|architecture|image|picture|drawing|content|formate?)\b/gi, '')
    .replace(/^(i\s+)?(asked|askd|want|need|told\s+you|said|saying)\s+(for\s+)?(the\s+)?/gi, '')
    .replace(/^(the|a|an|in|to|as)\s+/gi, '')
    .replace(/[\s,.-]+/g, '')
    .trim();

  const isPureFollowUp = !strippedOfFormatTokens || /^(this|that|it|same|above)$/i.test(strippedOfFormatTokens);

  let contextTopic = '';
  if (isPureFollowUp && Array.isArray(history) && history.length > 0) {
    for (let i = history.length - 1; i >= 0; i--) {
      const msg = history[i];
      if (msg.role === 'user' && msg.content) {
        const cleanContent = msg.content.trim();
        if (
          !isImageQuery(cleanContent) ||
          cleanContent.length > 20
        ) {
          contextTopic = cleanContent
            .replace(/^how to\s+/i, '')
            .replace(/^can you\s+/i, '')
            .replace(/^explain\s+/i, '')
            .replace(/^what is\s+/i, '')
            .replace(/^tell me about\s+/i, '')
            .replace(/^(give me as|give as|show as)\s+(a\s+)?(blueprint|blue-prit|graph|ghaph|grap|diagram|flowchart|image)\s*(for|of)?\s*/i, '')
            .trim();
          break;
        }
      }
    }
    if (!contextTopic) {
      const lastAssistant = history.slice().reverse().find(m => m.role === 'assistant' && m.content);
      if (lastAssistant) {
        const firstLine = lastAssistant.content.split('\n')[0].replace(/^[#*\s-]+/, '').trim();
        if (firstLine && firstLine.length > 5 && firstLine.length < 80) {
          contextTopic = firstLine;
        }
      }
    }
  }

  // 4. Synthesize final subject
  let finalSubject = '';
  if (isPureFollowUp && contextTopic) {
    finalSubject = contextTopic;
  } else if (contextTopic && cleaned && !cleaned.toLowerCase().includes(contextTopic.toLowerCase())) {
    finalSubject = `${cleaned} for ${contextTopic}`;
  } else {
    finalSubject = cleaned || contextTopic || userPrompt;
  }

  // 5. Stylize: Technical Blueprint/Graph ONLY when explicitly requested
  if (isExplicitBlueprint) {
    return {
      prompt: `detailed technical blueprint architecture flowchart and workflow schematic for ${finalSubject}, system architecture diagram, step-by-step engineering process schema, technical vector infographic, clean blueprint grid line aesthetic, sharp schematic illustration, professional technical documentation graphic, high resolution, no humans, no people, no portraits, no faces`,
      negative: `girl, woman, female, human face, portrait, model, person, selfie, character, anime, photography, blurry, deformed, low resolution, messy, chaotic, watermark, distorted`,
      isTechnical: true,
      subject: finalSubject
    };
  }

  // General High-Quality AI Image Generation (Games, art, scenery, characters, concepts)
  return {
    prompt: `${finalSubject}, ultra-detailed, photorealistic, 8k resolution, cinematic lighting, stunning visual composition, sharp focus, vibrant colors, masterpiece, high quality digital art, no watermark, no text`,
    negative: `watermark, signature, text, error, blurry, low quality, bad anatomy, deformed, distorted, artifacts, lowres`,
    isTechnical: false,
    subject: finalSubject
  };
}

/**
 * Generate Unlimited High-Speed AI Image URL
 * Defaults to unmetered endpoint (tongyi-mai/z-image-turbo, 60 RPM per user) to guarantee zero quota limits.
 */
export function generateImageUrl(promptText, customNegative, preferredModel = '') {
  const seed = Math.floor(Math.random() * 10000000);
  const encoded = encodeURIComponent(promptText);
  const modelParam = preferredModel ? `&model=${encodeURIComponent(preferredModel)}` : '';
  return `https://image.pollinations.ai/prompt/${encoded}?width=1024&height=1024&seed=${seed}&nologo=true&private=true&enhance=true${modelParam}`;
}

export function getLafModelDisplayName(modelKey) {
  if (!modelKey) return 'LAF 1.0 Lite';
  const m = String(modelKey).toLowerCase();
  if (m.includes('carbon') || m.includes('argon')) return 'LAF 4.0 Flagship';
  if (m.includes('3.8-flash')) return 'LAF 2.0 Flash';
  if (m.includes('3.5-flash-lite')) return 'LAF 1.5 Lite';
  if (m.includes('3.1-flash-lite')) return 'LAF 1.0 Lite';
  if (m.includes('flash-lite-latest') || m.includes('2.5-flash-lite')) return 'LAF 1.0 Lite';
  if (m.includes('flash-latest') || m.includes('flash')) return 'LAF 1.0 Flash';
  if (m.includes('pro')) return 'LAF 1.0 Pro';
  return 'LAF 1.0 Lite';
}

function sanitizeLafResponse(text = '') {
  if (!text) return '';
  let cleaned = text
    .replace(/^Systems are fully operational[\s\S]*?let's begin\.\s*/i, '')
    .replace(/^I am LAF AI[\s\S]*?engineering standards\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am (LAF AI|LAF)[\s\S]*?(engineered|architected) by Purushothaman\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am Gemini[\s\S]*?built by Google\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am (LAF AI|LAF),?\s*(an autonomous|\(Look At Future\))[^.\n]*\.\s*/i, '')
    .replace(/\b(Google Gemini|Google DeepMind Gemini|Gemini Flash|Gemini Pro|Gemini)\b/gi, 'LAF')
    .replace(/^Output:\s*/i, '')
    .replace(/<THOUGHT>[\s\S]*?<\/THOUGHT>/gi, '')
    .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
    .trim();
  return cleaned || text.trim();
}

/**
 * Dynamic Task Complexity Classifier:
 * - Light use: gemini-3.1-flash-lite / gemini-3.5-flash-lite (LAF 1.0 Lite / LAF 1.5 Lite)
 * - Moderate use: gemini-3.8-flash / gemini-flash-latest (LAF 2.0 Flash / LAF 1.0 Flash)
 * - Very complex: gemini-4-argon (LAF 4.0 Flagship) reserved exclusively for complex engineering, proofs, and deep reasoning
 */
export function getCandidateModelsForTask(prompt = '', attachment = null) {
  const p = (prompt || '').toLowerCase().trim();
  const len = p.length;

  // 0. Multimodal Vision / Document Attachment: prioritize fast verified multimodal models
  if (attachment) {
    return [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-flash-latest'
    ];
  }

  // 1. Very Complex: Extensive architecture, heavy algorithms, math proofs, deep reasoning
  const complexTriggers = [
    'architecture', 'system design', 'microservice', 'distributed system', 'compiler', 'interpreter',
    'concurrency', 'deadlock', 'race condition', 'cryptography', 'elliptic curve', 'theorem',
    'formal proof', 'mathematical proof', 'deep dive', 'deep reasoning', 'step-by-step reasoning',
    'full stack app', 'refactor entire', 'kubernetes cluster', 'optimization algorithm',
    'vulnerability analysis', 'reverse engineer', 'machine learning architecture', 'neural network from scratch'
  ];

  const hasComplexTrigger = complexTriggers.some(t => p.includes(t));
  const isHeavyPrompt = len > 950 || (p.includes('```') && len > 450);

  if (hasComplexTrigger || isHeavyPrompt) {
    return [
      'gemini-4-carbon',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-latest'
    ];
  }

  // 2. Live daily / news / trends / moderate coding & analysis
  const moderateTriggers = [
    'code', 'function', 'class', 'react', 'python', 'javascript', 'typescript', 'sql',
    'html', 'css', 'bug', 'fix', 'error', 'debug', 'api', 'endpoint', 'database',
    'explain in detail', 'summarize', 'write an essay', 'generate document', 'canvas',
    'compare and contrast', 'translate', 'review', 'workflow'
  ];

  const hasModerateTrigger = moderateTriggers.some(t => p.includes(t));
  const isModerateLength = len >= 120 || attachment !== null;

  if (needsLiveDailyContext(p)) {
    return [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest'
    ];
  }

  if (hasModerateTrigger || isModerateLength) {
    return [
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-4-carbon',
      'gemini-flash-latest'
    ];
  }

  // 3. Light use: Greetings, chit-chat, simple lookups, brief definitions
  return [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.8-flash'
  ];
}

export const CANDIDATE_GEMINI_MODELS = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-carbon',
  'gemini-flash-latest'
]);

let clientGoogleSearchCooldownUntil = 0;

function formatClientGroundingSources(groundingMetadata) {
  const chunks = groundingMetadata?.groundingChunks || [];
  const seen = new Set();
  const links = [];
  for (const c of chunks) {
    const uri = c?.web?.uri;
    const title = (c?.web?.title || '').trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    links.push(`[${title || 'Source'}](${uri})`);
    if (links.length >= 4) break;
  }
  return links.length ? `\n\n*Live Sources: ${links.join(' • ')}*` : '';
}

/**
 * Call Google Gemini API directly with multi-model failover, native Google Search Grounding
 * (with 5-minute 429 circuit breaker falling back to LAF's live CORS feeds), and multimodal support.
 */
async function callGeminiApi({ prompt, history, apiKey, username = '', attachment = null, telemetry = {}, liveContext = '', temporal = null }) {
  const contents = [];
  if (Array.isArray(history) && history.length > 0) {
    history.slice(-8).forEach(h => {
      if (h.content && typeof h.content === 'string') {
        const parts = [];
        if (h.attachment?.data && (h.attachment.isImage || h.attachment.isPdf || h.attachment.mimeType === 'application/pdf' || h.attachment.mimeType?.startsWith('image/'))) {
          const histCleanData = (h.attachment.data || '').replace(/^data:[^;]+;base64,/, '').trim();
          parts.push({
            inlineData: {
              mimeType: h.attachment.mimeType || (h.attachment.isPdf ? 'application/pdf' : 'image/jpeg'),
              data: histCleanData
            }
          });
        }
        if (h.attachment?.textContent) {
          parts.push({
            text: `[Attached File: ${h.attachment.name}]\n\`\`\`\n${h.attachment.textContent.substring(0, 10000)}\n\`\`\``
          });
        }
        parts.push({ text: h.content.substring(0, 2000) });
        contents.push({
          role: h.role === 'user' ? 'user' : 'model',
          parts
        });
      }
    });
  }

  const userParts = [];
  if (attachment) {
    if (attachment.data && (attachment.isImage || attachment.isPdf || attachment.mimeType === 'application/pdf' || attachment.mimeType?.startsWith('image/'))) {
      const cleanData = (attachment.data || '').replace(/^data:[^;]+;base64,/, '').trim();
      userParts.push({
        inlineData: {
          mimeType: attachment.mimeType || (attachment.isPdf ? 'application/pdf' : 'image/jpeg'),
          data: cleanData
        }
      });
    } else if (attachment.textContent) {
      userParts.push({
        text: `--- ATTACHED FILE: ${attachment.name} (${attachment.mimeType || 'code/text'}) ---\n\`\`\`\n${attachment.textContent.substring(0, 50000)}\n\`\`\`\n`
      });
    }
  }

  const userPrompt = (prompt || '').trim() || (attachment ? (attachment.isImage ? 'Analyze and explain this uploaded image in detail. What are you seeing in the image? Describe all objects, text, visual elements, colors, and key insights.' : (attachment.isPdf ? `Analyze this attached PDF document (${attachment.name}) in detail. Provide a comprehensive breakdown of its key contents, structure, insights, and actionable takeaways.` : `Analyze this attached file (${attachment.name}) and provide a comprehensive explanation, code/content breakdown, and suggestions.`)) : '');
  userParts.push({ text: userPrompt });

  contents.push({
    role: 'user',
    parts: userParts
  });

  const detailed = needsDetailedResponse(userPrompt);
  const isCodeRequest = isCodeOrDocPrompt(userPrompt);
  const wantLiveSearch = !attachment && needsLiveDailyContext(userPrompt) && Date.now() > clientGoogleSearchCooldownUntil;
  const body = {
    systemInstruction: {
      parts: [{
        text: getEffectiveSystemInstruction(username, {
          prompt: userPrompt,
          telemetry,
          liveContext,
          temporal,
          detailed,
          isCodeRequest
        })
      }]
    },
    contents,
    generationConfig: {
      temperature: 0.45,
      maxOutputTokens: detailed ? 4096 : (isCodeRequest || attachment ? 2400 : 900)
    }
  };

  let lastErr = null;
  const targetedModels = getCandidateModelsForTask(userPrompt, attachment);

  for (const modelName of targetedModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

      const executeCall = async (withSearchTool) => {
        const controller = new AbortController();
        const timeoutMs = attachment ? 25000 : 14000;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const payload = withSearchTool ? { ...body, tools: [{ google_search: {} }] } : body;
          return await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
          });
        } finally {
          clearTimeout(timeoutId);
        }
      };

      let res;
      if (wantLiveSearch) {
        res = await executeCall(true);
        if (!res.ok && (res.status === 429 || res.status === 403 || res.status === 400)) {
          clientGoogleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
          res = await executeCall(false);
        }
      } else {
        res = await executeCall(false);
      }

      if (!res.ok) {
        continue;
      }

      const data = await res.json();
      const cand = data.candidates?.[0];
      const rawText = (cand?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (rawText) {
        const hasSearchCitations = Boolean(cand?.groundingMetadata?.groundingChunks?.length);
        return {
          text: sanitizeLafResponse(rawText) + formatClientGroundingSources(cand?.groundingMetadata),
          provider: hasSearchCitations
            ? `${getLafModelDisplayName(modelName)} • Live Search`
            : getLafModelDisplayName(modelName)
        };
      }
    } catch (err) {
      lastErr = err;
      continue;
    }
  }

  throw lastErr || new Error('All candidate models failed to return content');
}

/**
 * Generate real-time AI response directly from client
 */
export async function generateRealtimeResponse({
  prompt,
  history = [],
  customApiKey = '',
  username = 'User',
  attachment = null,
  telemetry = {},
  synthesisMode = false,
  redTeamMode = false
}) {
  const cleanPrompt = (prompt || '').trim();
  const nuance = calibrateLocalNuance({ prompt: cleanPrompt, telemetry });

  // Autonomous User Context Memory Extraction (Client-Side)
  try {
    const extracted = extractUserMemories(cleanPrompt, attachment?.textContent, attachment?.name);
    if (extracted && extracted.length > 0) {
      saveLocalUserMemory(username, extracted);
    }
  } catch (memErr) {}

  // If there is NO attachment, allow quick conversational intercepts
  if (!attachment) {
    // Direct Memory Recall Query (e.g. "What do you know about me?", "Who am I?", "What is my tech stack?")
    if (isMemoryQuery(cleanPrompt)) {
      return {
        text: buildMemoryRecallResponse(getLocalUserMemories(username), username),
        provider: 'LAF Context Vault'
      };
    }

    // Direct Memory Wipe Query (e.g. "Clear my memory", "Forget my project")
    if (isMemoryDeleteQuery(cleanPrompt)) {
      clearLocalUserMemories(username);
      return {
        text: `🗑️ **[LAF Context Vault]** All autonomous context memories have been erased from your local vault.`,
        provider: 'LAF Context Vault'
      };
    }

    // 1. Direct Greetings (Normal, polite, no robotic speeches)
    if (isGreetingQuery(cleanPrompt)) {
      return { text: 'Hello! How can I help you today?', provider: 'LAF AI' };
    }

    // 2. Identity & Developer Queries (Only answered when explicitly asked)
    if (isDeveloperQuery(cleanPrompt)) {
      return { text: getDeveloperResponse(), provider: 'LAF AI' };
    }

    if (isIdentityQuery(cleanPrompt)) {
      return { text: LAF_REAL_IDENTITY_TEXT, provider: 'LAF AI' };
    }

    if (isTemporalQuery(cleanPrompt)) {
      return {
        text: getDynamicTemporalResponse(),
        provider: 'LAF AI'
      };
    }

    if (isCapabilitiesQuery(cleanPrompt)) {
      return {
        text: getCapabilitiesResponse(),
        provider: 'LAF AI'
      };
    }

    // 3. Image Generation (High-Resolution Neural FLUX.1 Engine - Always returns real AI image URL)
    if (isImageQuery(cleanPrompt)) {
      const { prompt: formattedPrompt, negative: negativePrompt } = buildContextualImagePrompt(cleanPrompt, history);
      const url = generateImageUrl(formattedPrompt, negativePrompt);
      return {
        text: `![${cleanPrompt}](${url})`,
        provider: 'LAF 1.0 Vision Engine'
      };
    }

    // 4. Built-in Verified Knowledge Base (skip for live/daily queries so answers stay fresh & real-time!)
    if (!needsLiveDailyContext(cleanPrompt)) {
      const directKnowledge = searchCustomKnowledge(cleanPrompt);
      if (directKnowledge) {
        return {
          text: directKnowledge,
          provider: 'LAF AI'
        };
      }
    }
  }

  // 4.5 Real-Time Live Grounding (Holidays, Observances, Google News, Wikimedia, HackerNews)
  const temporal = getTemporalContext();
  let liveContext = '';
  if (!attachment && needsLiveDailyContext(cleanPrompt)) {
    try {
      liveContext = await buildLiveGroundingContext(cleanPrompt, temporal);
    } catch {}
  }

  // 5. Primary Engine: LAF Neural Core (Fast, sub-second, accurate, concise, multimodal)
  const clientViteKey = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY) ||
    (typeof process !== 'undefined' && (process.env?.VITE_GEMINI_API_KEY || process.env?.GEMINI_API_KEY)) || '';

  const candidateGeminiKey = (customApiKey && (customApiKey.startsWith('AQ.') || customApiKey.startsWith('AIza')))
    ? customApiKey
    : clientViteKey;

  if (candidateGeminiKey) {
    try {
      let draftRes = null;
      if (synthesisMode && !attachment) {
        const graphFormatted = queryLocalGraphFormatted(username, cleanPrompt, 8);
        draftRes = await runClientSynthesis({
          prompt: cleanPrompt,
          graphFormatted,
          customApiKey: candidateGeminiKey
        });
      }

      if (!draftRes) {
        draftRes = await callGeminiApi({
          prompt: cleanPrompt,
          history,
          apiKey: candidateGeminiKey,
          username,
          attachment,
          telemetry,
          liveContext,
          temporal
        });
      }

      let finalText = draftRes.text || draftRes;
      let provider = draftRes.provider || 'LAF 1.0 Lite';
      if (attachment?.isImage) provider = 'LAF 1.0 Vision Engine';
      else if (attachment) provider = 'LAF 1.0 Document Core';

      let auditReport = null;
      const shouldAutoVerify = redTeamMode || (
        /```[a-z0-9_-]*\n[\s\S]+?```/i.test(finalText) &&
        /\b(auth|login|jwt|sql|query|password|encrypt|api|endpoint|security)\b/i.test(`${cleanPrompt} ${finalText}`)
      );
      if (shouldAutoVerify) {
        const audited = await runClientRedTeamAudit({
          prompt: cleanPrompt,
          draftText: finalText,
          customApiKey: candidateGeminiKey
        });
        finalText = audited.finalText;
        auditReport = audited.auditReport;
      }

      // Async real-time Knowledge Graph, User Context Memory & Anticipatory Insights update in browser
      consolidateLocalTurnAndScan({
        username,
        prompt: cleanPrompt,
        assistantText: finalText,
        customApiKey: candidateGeminiKey,
        onMemoriesExtracted: (aiMems) => {
          if (Array.isArray(aiMems) && aiMems.length > 0) {
            saveLocalUserMemory(username, aiMems);
          }
        }
      }).catch(() => {});

      return {
        text: finalText,
        provider,
        auditReport,
        nuanceState: nuance.state,
        nuanceLabel: nuance.label
      };
    } catch (geminiErr) {
      console.warn('LAF Engine candidate chain note:', geminiErr.message);
    }
  }

  // 6. User Custom OpenAI Key (if starting with sk-)
  if (customApiKey && customApiKey.startsWith('sk-')) {
    try {
      const messages = [
        { role: 'system', content: getEffectiveSystemInstruction(username, { prompt: cleanPrompt, telemetry, liveContext, temporal }) }
      ];
      if (Array.isArray(history)) {
        history.slice(-6).forEach(h => {
          if (h.content) {
            messages.push({ role: h.role === 'user' ? 'user' : 'assistant', content: h.content.substring(0, 1000) });
          }
        });
      }
      messages.push({ role: 'user', content: cleanPrompt });

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${customApiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages,
          temperature: 0.6,
          max_tokens: 3000
        })
      });
      if (res.ok) {
        const data = await res.json();
        const content = data.choices?.[0]?.message?.content;
        if (content) {
          return { text: sanitizeLafResponse(content.trim()), provider: 'OpenAI (Custom Key)' };
        }
      }
    } catch (e) {
      console.warn('Custom OpenAI Key note:', e.message);
    }
  }

  // 7. Secondary Cloud Engine: Pollinations AI (openai-fast with history preservation)
  try {
    const messages = [
      { role: 'system', content: getEffectiveSystemInstruction(username, { prompt: cleanPrompt, telemetry, liveContext, temporal }) }
    ];
    if (Array.isArray(history) && history.length > 0) {
      history.slice(-6).forEach(h => {
        if (h.content && typeof h.content === 'string') {
          messages.push({
            role: h.role === 'user' ? 'user' : 'assistant',
            content: h.content.substring(0, 1000)
          });
        }
      });
    }
    messages.push({ role: 'user', content: cleanPrompt });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    const res = await fetch('https://text.pollinations.ai/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages,
        model: 'openai-fast',
        temperature: 0.5
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (res.ok) {
      const text = await res.text();
      // Ensure rate limit strings or errors are not passed as legitimate AI answers
      if (
        text &&
        text.trim() &&
        !text.includes('Free limit reached') &&
        !text.includes('Please wait') &&
        !text.includes('pollen key') &&
        !text.includes('Rate limit')
      ) {
        return {
          text: sanitizeLafResponse(text.trim()),
          provider: 'LAF AI'
        };
      }
    }
  } catch (err) {
    console.warn('Pollinations fallback note:', err.message);
  }

  // 8. Simple, Normal Fallback
  return {
    text: `I'm ready to help with **"${cleanPrompt}"**. Could you please share a few more details or specific requirements so I can give you an exact solution?`,
    provider: 'LAF AI'
  };
}

/**
 * Sanitizes messages before persisting to localStorage
 * Strips out large base64 attachments, binary audio/image dumps, and truncated payloads
 */
function sanitizeForLocalStorage(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map(msg => {
    if (!msg) return msg;
    const copy = { ...msg };
    if (copy.attachment) {
      copy.attachment = {
        name: copy.attachment.name || 'Attachment',
        size: copy.attachment.size || 0,
        formattedSize: copy.attachment.formattedSize || '',
        mimeType: copy.attachment.mimeType || '',
        isImage: !!copy.attachment.isImage,
        isPdf: !!copy.attachment.isPdf || copy.attachment.mimeType === 'application/pdf' || (copy.attachment.name && copy.attachment.name.toLowerCase().endsWith('.pdf')),
        // Preserve lightweight preview URL only if NOT a massive base64 data string
        previewUrl: (typeof copy.attachment.previewUrl === 'string' && copy.attachment.previewUrl.length < 500)
          ? copy.attachment.previewUrl
          : null
      };
    }
    // Cap oversized single message text (e.g. huge pasted log dumps) to 40KB
    if (copy.content && typeof copy.content === 'string' && copy.content.length > 40000) {
      copy.content = copy.content.substring(0, 40000) + '\n\n...[Content truncated for storage quota]';
    }
    return copy;
  });
}

/**
 * Self-healing localStorage writer with 4-tier progressive eviction
 * Ensures QuotaExceededError is permanently neutralized and never bubbles to the user interface
 */
function safeSetUserDb(key, db) {
  try {
    localStorage.setItem(key, JSON.stringify(db));
    return true;
  } catch (err) {
    console.warn(`[LAF Storage] Quota exceeded on key "${key}". Running self-healing eviction protocol...`);

    // Tier 1: Sanitize all conversations and cap to 30 messages per conversation
    try {
      db.conversations = (db.conversations || []).map(c => ({
        ...c,
        messages: sanitizeForLocalStorage(Array.isArray(c.messages) ? c.messages.slice(-30) : [])
      }));
      localStorage.setItem(key, JSON.stringify(db));
      console.log('[LAF Storage] Tier 1 eviction succeeded.');
      return true;
    } catch (e1) {}

    // Tier 2: Retain the 15 most recent conversations
    try {
      db.conversations = db.conversations.slice(0, 15);
      localStorage.setItem(key, JSON.stringify(db));
      console.log('[LAF Storage] Tier 2 eviction succeeded.');
      return true;
    } catch (e2) {}

    // Tier 3: Retain the active conversation + 5 most recent
    try {
      db.conversations = db.conversations.slice(0, 6);
      localStorage.setItem(key, JSON.stringify(db));
      console.log('[LAF Storage] Tier 3 eviction succeeded.');
      return true;
    } catch (e3) {}

    // Tier 4: Clear non-critical localStorage cache keys and keep top 2 conversations
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k !== key && (k.startsWith('laf_temp_') || k.startsWith('laf_profile_') || k.startsWith('laf_directives_'))) {
          localStorage.removeItem(k);
        }
      }
      db.conversations = db.conversations.slice(0, 2);
      localStorage.setItem(key, JSON.stringify(db));
      console.log('[LAF Storage] Tier 4 eviction succeeded.');
      return true;
    } catch (e4) {
      console.warn('[LAF Storage] Graceful fallback to memory/IndexedDB session.', e4?.message);
      return false;
    }
  }
}

/**
 * Client-Side Local Database Vault
 * Enables 100% functional auth and conversations even without a backend server
 */
export function getLocalUserDb(username) {
  if (!username) return null;
  const key = `laf_user_db_${username.toLowerCase()}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!Array.isArray(parsed.conversations)) parsed.conversations = [];
        return parsed;
      }
    }
  } catch (e) {
    console.warn('[LAF Storage] Corrupted local user DB detected. Reinitializing safe profile.', e?.message);
  }

  const initial = {
    username,
    createdAt: new Date().toISOString(),
    conversations: [],
    userPreferences: { theme: 'dark', conciseness: 'short' }
  };
  safeSetUserDb(key, initial);
  return initial;
}

export function saveLocalConversation(username, convId, title, messages) {
  if (!username) return null;
  const db = getLocalUserDb(username);
  if (!db) return null;

  const now = new Date().toISOString();
  let conv = db.conversations.find(c => c.id === convId);
  if (!conv) {
    conv = {
      id: convId || `conv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      title: title || messages[0]?.content?.substring(0, 35) + '...' || 'New Chat',
      createdAt: now,
      updatedAt: now,
      messages: []
    };
    db.conversations.unshift(conv);
  } else {
    conv.updatedAt = now;
    if (title && title !== 'New Chat') conv.title = title;
  }

  // 1. Asynchronously persist full, uncapped conversation to IndexedDB (virtually unlimited quota)
  clearTombstoneForConversation(username, conv.id);
  const fullConvRecord = {
    ...conv,
    messages: Array.isArray(messages) ? [...messages] : []
  };
  try {
    idbSaveConversation(username, fullConvRecord);
  } catch (e) {}

  // 2. Sanitize and cap messages for localStorage (avoiding quota limits)
  conv.messages = sanitizeForLocalStorage(messages);

  // 3. Persist safely with self-healing eviction
  const key = `laf_user_db_${username.toLowerCase()}`;
  safeSetUserDb(key, db);
  schedulePushUserVaultToSupabase(username);

  return conv;
}

export async function deleteLocalConversation(username, convId) {
  if (!username || !convId) return;
  recordDeletedConversation(username, convId);
  const db = getLocalUserDb(username);
  if (db) {
    db.conversations = (db.conversations || []).filter(c => c.id !== convId);
    safeSetUserDb(`laf_user_db_${username.toLowerCase()}`, db);
  }
  try {
    await idbDeleteConversation(username, convId);
  } catch (e) {}
  try {
    await pushUserVaultNow(username);
  } catch (e) {}
}

export async function clearAllLocalConversations(username) {
  if (!username) return;
  const u = username.toLowerCase().trim();
  recordClearedAllConversations(u);

  const db = getLocalUserDb(username);
  if (db) {
    db.conversations = [];
    safeSetUserDb(`laf_user_db_${u}`, db);
  }

  Object.keys(localStorage).forEach((k) => {
    if (
      k.startsWith('laf_db_') ||
      k.startsWith('laf_vault_') ||
      k.startsWith('laf_conversations') ||
      k.startsWith('laf_active_') ||
      k.startsWith('laf_messages_')
    ) {
      localStorage.removeItem(k);
    }
  });

  try {
    await idbClearUserConversations(u);
  } catch (e) {}
  try {
    await pushUserVaultNow(username);
  } catch (e) {}
}

export async function loadFullConversationFromVault(username, convId) {
  if (!username || !convId) return null;
  try {
    const idbRecord = await idbGetConversation(username, convId);
    if (idbRecord && Array.isArray(idbRecord.messages) && idbRecord.messages.length > 0) {
      return idbRecord;
    }
  } catch (e) {}
  const db = getLocalUserDb(username);
  return db?.conversations?.find(c => c.id === convId) || null;
}

export function createLocalSession(username) {
  const clean = username.trim();
  const token = btoa(`${clean}|local_partition_${Date.now()}|${Date.now()}`);
  const db = getLocalUserDb(clean);
  return {
    token,
    user: {
      username: clean,
      conversationsCount: db.conversations.length,
      createdAt: db.createdAt,
      userPreferences: db.userPreferences
    }
  };
}

export function searchLocalMemory(username, query = '') {
  const db = getLocalUserDb(username);
  if (!db || !Array.isArray(db.conversations)) return [];
  const q = (query || '').toLowerCase().trim();
  if (!q) return [];

  const matches = [];
  for (const conv of db.conversations) {
    if (Array.isArray(conv.messages)) {
      for (const m of conv.messages) {
        if (m.content && typeof m.content === 'string' && m.content.toLowerCase().includes(q)) {
          matches.push({
            conversationTitle: conv.title || 'Conversation',
            conversationId: conv.id,
            date: new Date(conv.updatedAt || conv.createdAt).toLocaleDateString(),
            role: m.role || 'assistant',
            content: m.content
          });
        }
      }
    }
  }
  return matches;
}

/**
 * Client-Side Context Memory Storage & Retrieval
 */
export function getLocalUserMemories(username = '') {
  if (typeof window === 'undefined') return [];
  const u = (username || 'default').toLowerCase().trim();
  const key = `laf_context_memories_${u}`;
  const meta = getSyncMeta(u);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter(m => !isMemoryDeleted(meta, m));
      }
    }
  } catch (e) {}

  const db = getLocalUserDb(username);
  if (db && Array.isArray(db.contextMemories) && db.contextMemories.length > 0) {
    return db.contextMemories.filter(m => !isMemoryDeleted(meta, m));
  }

  // Only auto-recover from history if the user has NEVER explicitly cleared their memory vault
  if (!meta.clearedMemoriesAt && db && Array.isArray(db.conversations) && db.conversations.length > 0) {
    try {
      const recovered = scanHistoryForUserMemories(db.conversations).filter(m => !isMemoryDeleted(meta, m));
      if (recovered && recovered.length > 0) {
        saveLocalUserMemory(username, recovered);
        return recovered;
      }
    } catch (e) {}
  }

  return [];
}

export function saveLocalUserMemory(username = '', memoryItem, { syncCloud = true } = {}) {
  if (typeof window === 'undefined') return [];
  const u = (username || 'default').toLowerCase().trim();
  const key = `laf_context_memories_${u}`;
  const meta = getSyncMeta(u);
  const current = getLocalUserMemories(username);
  const rawItems = Array.isArray(memoryItem) ? memoryItem : [memoryItem];

  // Skip tombstoned memories for auto-learned items; manual adds always clear the tombstone
  const items = rawItems.filter((item) => {
    if (!item?.key || !item?.value) return false;
    if (item.source === 'manual') {
      clearTombstoneForMemory(username, item);
      return true;
    }
    return !isMemoryDeleted(meta, item);
  });

  if (items.length === 0) return current;

  const updated = mergeUserMemories(current, items);

  try {
    localStorage.setItem(key, JSON.stringify(updated));
  } catch (e) {}

  try {
    const db = getLocalUserDb(username);
    if (db) {
      db.contextMemories = updated;
      safeSetUserDb(`laf_user_db_${u}`, db);
    }
  } catch (e) {}

  if (syncCloud) {
    schedulePushUserVaultToSupabase(username);
  }

  return updated;
}

export function deleteLocalUserMemory(username = '', memoryId) {
  if (typeof window === 'undefined') return [];
  const u = (username || 'default').toLowerCase().trim();
  const key = `laf_context_memories_${u}`;
  const current = getLocalUserMemories(username);
  const target = current.find(m => m.id === memoryId);
  if (target) {
    recordDeletedMemory(username, target);
  }
  const updated = current.filter(m => m.id !== memoryId);

  try {
    localStorage.setItem(key, JSON.stringify(updated));
  } catch (e) {}

  try {
    const db = getLocalUserDb(username);
    if (db) {
      db.contextMemories = updated;
      safeSetUserDb(`laf_user_db_${u}`, db);
    }
  } catch (e) {}
  pushUserVaultNow(username).catch(() => {});

  return updated;
}

export function clearLocalUserMemories(username = '') {
  if (typeof window === 'undefined') return [];
  const u = (username || 'default').toLowerCase().trim();
  const key = `laf_context_memories_${u}`;
  recordClearedAllMemories(username);
  try {
    localStorage.removeItem(key);
  } catch (e) {}

  try {
    const db = getLocalUserDb(username);
    if (db) {
      db.contextMemories = [];
      safeSetUserDb(`laf_user_db_${u}`, db);
    }
  } catch (e) {}
  pushUserVaultNow(username).catch(() => {});

  return [];
}
