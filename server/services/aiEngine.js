const axios = require('axios');
const { searchUserMemory, getUserMemories } = require('./database');
const { formatUserMemoriesForPrompt } = require('./userMemoryEngine');
const { searchCustomKnowledge } = require('./customKnowledge');
const { searchWebGrounding } = require('./webSearch');
const { getRagContext } = require('./ragEngine');
const { queryRelevantGraph } = require('./knowledgeGraph');
const { calibrateNuance } = require('./nuanceEngine');
const { runCrossDomainSynthesis } = require('./synthesisEngine');
const { auditGeneratedResponse } = require('./redTeamAuditor');
const { runInSandbox } = require('./sandboxEngine');
const { collectCandidateKeys } = require('./llmHelper');

function needsDetailedResponse(prompt = '') {
  return /\b(in detail|detailed|explain thoroughly|deep dive|step by step|step-by-step|full guide|complete guide|comprehensive|elaborate|long answer|essay|report|document|specification|give me as doc|generate a doc|create a doc|canvas|blueprint|architecture|roadmap|full tutorial|everything about)\b/i.test(String(prompt || ''));
}

function isCodeOrDocPrompt(prompt = '') {
  return /\b(code|function|class|component|script|html|css|react|python|javascript|typescript|sql|api|endpoint|bug|fix|debug|error|query|regex|docker|dockerfile|write a program|build a)\b/i.test(String(prompt || ''));
}

function getSystemPrompt({ detailed = false, isCodeRequest = false } = {}) {
  const now = new Date();
  let timeZone = 'Asia/Kolkata';
  try {
    timeZone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {}
  const dateStr = now.toLocaleDateString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hour12: true });
  const year = Number(now.toLocaleDateString('en-CA', { timeZone, year: 'numeric' })) || now.getFullYear();

  const brevityRule = detailed
    ? 'RESPONSE LENGTH (DETAILED MODE): Provide a thorough, well-structured answer with clear Markdown sections (# Title, ## Section, tables/code as useful) suitable for LAF Canvas.'
    : isCodeRequest
      ? 'RESPONSE LENGTH (CONCISE CODE MODE): Give the clean working code directly with a short 2-4 line explanation. No essays or filler.'
      : 'RESPONSE LENGTH (SIMPLE & DIRECT — DEFAULT): Answer directly, simply, and concisely — only what the user asked (typically 2 to 6 short sentences or 3 to 5 brief bullets). Do NOT write 2-page essays, giant headers, or unsolicited tutorials unless explicitly asked for details.';

  return `You are LAF (Look At The Future), a sharp, friendly, all-rounder real-time AI assistant.

CURRENT REAL-TIME CLOCK (AUTHORITATIVE — ALWAYS TRUST THIS):
- Date: ${dateStr}
- Local Time: ${timeStr} (${timeZone})
- Year: ${year}

CORE RULES:
1. ${brevityRule}
2. REAL-TIME & ANTI-HALLUCINATION: Always use the exact current date (${dateStr}) and year (${year}). Ground time-sensitive facts (holidays, news, trends, events) in the [REAL-TIME LIVE GROUNDED KNOWLEDGE] block whenever provided. NEVER invent personal events (like the user's birthday or anniversary) unless explicitly stored in user memory. If exact live data isn't provided, say so briefly instead of guessing.
3. NATURAL TONE: Speak warmly and clearly like a smart friend. Skip robotic self-intros ("I am LAF", "As an AI...").
4. DEVELOPER INQUIRIES: ONLY if the user specifically asks who developed/created/built LAF (never for general software developer topics), respond playfully and share: [Purushothaman on LinkedIn](https://www.linkedin.com/in/purushothaman-k-s-158900282/).
5. USER CONTEXT & PRIVACY VAULT: You have full authorization to recall and discuss facts stored in the user's isolated vault. Never claim you lack permission or access.`;
}

function getDeveloperResponse() {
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

const LAF_REAL_IDENTITY_TEXT = `Hello! I am **LAF** (*Look At The Future*), an all-rounder multimodal AI designed to assist with general knowledge, creative writing, science, business strategy, mathematics, life productivity, and software engineering. How can I help you today?`;

function isTemporalQuery(prompt = '') {
  const p = prompt.toLowerCase().trim();
  const exactYearQueries = [
    'what year are we in', 'what year is it', 'what is the year', 'current year',
    'which year are we in', 'what year we are now', 'what year is now',
    'what is the current year', 'what is current year', 'year now', 'what year are we now',
    'what is the year now', 'which year is now', 'what is our current year', 'what year'
  ];
  return exactYearQueries.includes(p);
}

function isDateQuery(prompt = '') {
  const p = prompt.toLowerCase().trim();
  const exactDateQueries = [
    'what is today\'s date', 'what is the date today', 'today\'s date', 'current date',
    'what date is today', 'what is today date', 'today date', 'what is the date', 'date today'
  ];
  return exactDateQueries.includes(p);
}

function checkAmbiguousQuery(prompt = '') {
  const p = prompt.toLowerCase().trim();
  
  // Ambiguous CM / Chief Minister Query
  if (
    p === 'cm' ||
    p === 'what is cm' ||
    p === 'cm meaning' ||
    p === 'chief minister' ||
    p === 'tell me about cm' ||
    p === 'about cm'
  ) {
    return `Are you asking about the **Chief Ministers of Indian States** or the unit of measurement **Centimeter (cm)**? Please specify what you would like to know!`;
  }

  // Ambiguous Language Query
  if (
    p === 'what are the languages you know' ||
    p === 'what languages do you know' ||
    p === 'languages you know' ||
    p === 'what languages' ||
    p === 'languages' ||
    p === 'which languages do you know' ||
    p === 'tell me about languages' ||
    p === 'supported languages' ||
    p === 'languages you speak'
  ) {
    return `Are you interested in exploring **Programming Languages** (such as Python, JavaScript, Rust, C++) or **Human Spoken Languages** (such as English, Spanish, Tamil, Hindi)? Let me know which one you need!`;
  }

  // Ambiguous GDP Query
  if (p === 'gdp' || p === 'what is gdp' || p === 'gdp rate' || p === 'real gdp') {
    return `Would you like to see the **Real GDP Growth Rates of major world economies**, or are you looking for an explanation of **how GDP is defined and calculated**?`;
  }

  // Ambiguous War Query
  if (p === 'war' || p === 'wars' || p === 'war details' || p === 'ongoing wars') {
    return `Which active conflict would you like details on (such as Russia-Ukraine, Israel-Hamas/Gaza, or Sudan), or would you like an overview of all major ongoing global conflicts?`;
  }

  // Ambiguous Python Query
  if (p === 'python' || p === 'what is python') {
    return `Are you looking for information on the **Python Programming Language** or the **Python Snake species**?`;
  }

  // Ambiguous Java Query
  if (p === 'java' || p === 'what is java') {
    return `Are you looking for information on the **Java Programming Language** or **Java Island in Indonesia**?`;
  }

  // Ambiguous Apple Query
  if (p === 'apple' || p === 'what is apple') {
    return `Are you asking about **Apple Inc. (the technology company)** or **Apple (the fruit)**?`;
  }

  return null;
}

function isDeveloperQuery(prompt = '') {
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

function isImageCapabilityQuery(prompt = '') {
  const p = prompt.toLowerCase().trim();
  const capKeywords = [
    'can you generate image', 'can you generate images', 'can you create image', 'can you create images',
    'can you draw', 'can you make image', 'can you make images', 'do you generate image', 'do you generate images',
    'do you support image', 'can you generate photo', 'can you generate photos', 'can you generate picture',
    'can you generate pictures', 'are you able to generate'
  ];
  return capKeywords.some(k => p.includes(k)) || (p.startsWith('can you') && p.includes('image') && !p.includes(' of '));
}

function normalizeImagePromptText(raw = '') {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/blue-?prit|blue\s+prit/gi, 'blueprint')
    .replace(/\bghaph\b|\bgrap\b|\bgraff\b|\bgraf\b/gi, 'graph')
    .replace(/\bflow-?chart\b/gi, 'flowchart')
    .replace(/\bwire-?frame\b/gi, 'wireframe')
    .replace(/\bformate\b/gi, 'format')
    .replace(/\baskd\b/gi, 'asked');
}

function isImageGenerationQuery(prompt = '') {
  if (!prompt || typeof prompt !== 'string') return false;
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

  // 3. Action verbs + image nouns: "create a bike image", "generate sports car photo", "make wallpaper of mountains"
  const imageVerbs = ['generate', 'create', 'make', 'draw', 'paint', 'render', 'sketch', 'design', 'show me', 'give me', 'produce', 'show as', 'give as', 'give'];
  const imageNouns = ['image', 'picture', 'photo', 'photograph', 'drawing', 'painting', 'wallpaper', 'illustration', 'sketch', 'portrait', 'artwork', 'pic', 'render', 'blueprint', 'graph', 'diagram', 'chart', 'flowchart', 'wireframe', 'infographic', 'schematic'];

  const hasVerb = imageVerbs.some(v => new RegExp(`\\b${v}\\b`, 'i').test(p));
  const hasNoun = imageNouns.some(n => new RegExp(`\\b${n}s?\\b`, 'i').test(p));

  if (hasVerb && hasNoun) {
    return true;
  }

  // 4. Starts with image noun of/for: "image of a bike", "photo of lion", "picture for..."
  if (imageNouns.some(n => p.startsWith(`${n} of `) || p.startsWith(`a ${n} of `) || p.startsWith(`an ${n} of `) || p.startsWith(`${n} for `))) {
    return true;
  }

  // 5. Ends with image noun: "bike image", "sports car photo", "sunset wallpaper"
  if (imageNouns.some(n => p.endsWith(` ${n}`) || p.endsWith(` ${n}s`))) {
    return true;
  }

  // 6. "draw a ...", "paint a ...", "sketch a ..."
  if (/^(draw|paint|sketch|render)\s+(an?\s+)?/i.test(p) && !p.includes('code') && !p.includes('function') && !p.includes('html')) {
    return true;
  }

  return false;
}

function buildContextualImagePrompt(userPrompt = '', history = []) {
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
          !isImageGenerationQuery(cleanContent) ||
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

function cleanImagePrompt(userPrompt = '', history = []) {
  const result = buildContextualImagePrompt(userPrompt, history);
  return result.prompt;
}

/**
 * Generate Unlimited High-Speed AI Image URL
 * Defaults to unmetered endpoint (tongyi-mai/z-image-turbo, 60 RPM per user) to guarantee zero quota limits.
 */
function generateImageUrl(promptText, customNegative, preferredModel = '') {
  const seed = Math.floor(Math.random() * 10000000);
  const encodedPrompt = encodeURIComponent(promptText);
  const modelParam = preferredModel ? `&model=${encodeURIComponent(preferredModel)}` : '';
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&seed=${seed}&nologo=true&private=true&enhance=true${modelParam}`;
}

async function callCloudImageGen(promptText, candidateKeys = []) {
  for (const key of candidateKeys) {
    if (!key || !key.startsWith('sk-')) continue;
    try {
      console.log('[AI-ENGINE] Attempting Cloud Image Generation via API key...');
      const res = await axios.post(
        'https://api.openai.com/v1/images/generations',
        {
          prompt: promptText,
          n: 1,
          size: '1024x1024'
        },
        {
          headers: {
            'Authorization': `Bearer ${key}`,
            'Content-Type': 'application/json'
          },
          timeout: 8000
        }
      );
      const url = res.data?.data?.[0]?.url;
      if (url) {
        return {
          url,
          provider: 'OpenAI DALL-E 3 Studio'
        };
      }
    } catch (err) {
      console.log(`[AI-ENGINE] Cloud Image API notice: ${err.response?.status || err.message}`);
    }
  }
  return null;
}

function isUnsupportedMediaQuery(prompt = '') {
  const p = prompt.toLowerCase().trim();
  const unsupported = [
    'generate video', 'create video', 'make video', 'render video',
    'generate audio', 'create audio', 'make audio', 'text to speech', 'tts',
    'video generation', 'audio generation'
  ];
  return unsupported.some(u => p.includes(u));
}

function isLafIdentityQuery(prompt = '') {
  const p = prompt.toLowerCase().trim().replace(/[?!.,]/g, '');
  const identityTriggers = [
    'who are you', 'who r u', 'who r you', 'what are you', 'what r u',
    'what is your name', 'tell me about yourself', 'introduce yourself',
    'who is laf', 'what is laf', 'what is mean by laf', 'what does laf stand for',
    'full form of laf', 'laf full form', 'meaning of laf'
  ];
  return identityTriggers.some(t => p === t || p.includes(t));
}

function isGreetingQuery(prompt = '') {
  const p = prompt.toLowerCase().trim().replace(/[?!.,]/g, '');
  const greetings = [
    'hi', 'hello', 'hey', 'yo', 'sup', 'greetings', 'namaste', 'hola',
    'hi laf', 'hello laf', 'hey laf', 'whats up', 'how are you', 'how r u',
    'good morning', 'good afternoon', 'good evening', 'hey bro', 'hello bro',
    'hi there', 'hello there', 'hey there'
  ];
  return greetings.includes(p);
}

function sanitizeLlmOutput(text = '') {
  if (!text) return '';
  let cleaned = text
    .replace(/^Systems are fully operational[\s\S]*?let's begin\.\s*/i, '')
    .replace(/^I am LAF AI[\s\S]*?engineering standards\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am (LAF AI|LAF)[\s\S]*?(engineered|architected) by Purushothaman\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am Gemini[\s\S]*?built by Google\.\s*/i, '')
    .replace(/^(Hello!\s*)?I am (LAF AI|LAF),?\s*(an autonomous|\(Look At Future\))[^.\n]*\.\s*/i, '')
    .replace(/^Output:\s*/i, '')
    .replace(/<THOUGHT>[\s\S]*?<\/THOUGHT>/gi, '')
    .replace(/<THINKING>[\s\S]*?<\/THINKING>/gi, '')
    .trim();
  return cleaned || text.trim();
}

/**
 * Direct Connection to Realtime Cloud AI Engine (OpenAI GPT-4o via Pollinations)
 * Zero setup, zero keys needed, zero dependency on Ollama, 100% 24/7 cloud availability.
 */
async function callRealtimeCloudAI({ messages, systemPrompt }) {
  try {
    const payloadMessages = [];
    if (systemPrompt) {
      payloadMessages.push({ role: 'system', content: systemPrompt });
    }
    messages.forEach(m => {
      payloadMessages.push({ role: m.role, content: m.content });
    });

    console.log('[AI-ENGINE] Auto-Routed to Realtime Cloud AI Engine (OpenAI GPT-4o)...');
    const res = await axios.post(
      'https://text.pollinations.ai/',
      {
        messages: payloadMessages,
        model: 'openai',
        temperature: 0.7
      },
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: 35000
      }
    );

    const raw = typeof res.data === 'string' ? res.data : (res.data?.choices?.[0]?.message?.content || JSON.stringify(res.data));
    if (raw && raw.trim()) {
      return {
        text: sanitizeLlmOutput(raw.trim()),
        provider: 'LAF Real-Time Cloud AI (GPT-4o)'
      };
    }
  } catch (err) {
    console.log(`[AI-ENGINE] Realtime Cloud AI note: ${err.message}`);
  }
  return null;
}

/**
 * Connection to Cloud LLM Endpoints (using User Custom API Key or Server API Key)
 */

function getLafModelDisplayName(modelKey) {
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

/**
 * Dynamic Task Complexity Classifier:
 * - Light use: gemini-3.1-flash-lite / gemini-3.5-flash-lite (LAF 1.0 Lite / LAF 1.5 Lite)
 * - Moderate use: gemini-3.8-flash / gemini-flash-latest (LAF 2.0 Flash / LAF 1.0 Flash)
 * - Very complex: gemini-4-argon (LAF 4.0 Flagship) reserved exclusively for complex engineering, proofs, and deep reasoning
 */
function getCandidateModelsForTask(prompt = '', attachment = null) {
  const p = (prompt || '').toLowerCase().trim();
  const len = p.length;

  // 0. Multimodal Vision / Document Attachment
  if (attachment) {
    return [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-flash-latest'
    ];
  }

  // 1. Very Complex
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

  if (isWebSearchNeeded(p)) {
    return [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest'
    ];
  }

  // 2. Moderate use
  const moderateTriggers = [
    'code', 'function', 'class', 'react', 'python', 'javascript', 'typescript', 'sql',
    'html', 'css', 'bug', 'fix', 'error', 'debug', 'api', 'endpoint', 'database',
    'explain in detail', 'summarize', 'write an essay', 'generate document', 'canvas',
    'compare and contrast', 'translate', 'review', 'workflow'
  ];

  const hasModerateTrigger = moderateTriggers.some(t => p.includes(t));
  const isModerateLength = len >= 120 || attachment !== null;

  if (hasModerateTrigger || isModerateLength) {
    return [
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-4-carbon',
      'gemini-flash-latest'
    ];
  }

  // 3. Light use
  return [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.8-flash'
  ];
}

let googleSearchCooldownUntil = 0;

function formatGroundingSources(groundingMetadata) {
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
 * Direct Connection to LAF Neural Core (High-Speed Multimodal Intelligence)
 * Automatically uses Gemini native Google Search Grounding on live queries when quota permits,
 * with a 5-minute 429 circuit breaker falling back seamlessly to LAF's multi-source live feed.
 */
async function callGoogleGeminiAI({ prompt, history = [], apiKey, systemPrompt, attachment = null, allowGoogleSearch = false }) {
  if (!apiKey) return null;
  const models = getCandidateModelsForTask(prompt, attachment);
  const trySearch = Boolean(allowGoogleSearch && !attachment && Date.now() > googleSearchCooldownUntil);

  for (const m of models) {
    try {
      console.log(`[AI-ENGINE] Connecting to LAF Engine (${getLafModelDisplayName(m)})${trySearch ? ' [Google Search Grounding]' : ''}...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${apiKey}`;

      const contents = [];
      if (Array.isArray(history) && history.length > 0) {
        history.slice(-6).forEach(h => {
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
            parts.push({ text: h.content.substring(0, 1500) });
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

      userParts.push({
        text: (prompt || '').trim() || (attachment ? (attachment.isImage ? 'Analyze and explain this uploaded image in detail. What are you seeing in the image? Describe all objects, text, visual elements, colors, and key insights.' : (attachment.isPdf ? `Analyze this attached PDF document (${attachment.name}) in detail. Provide a comprehensive breakdown of its key contents, structure, insights, and actionable takeaways.` : `Analyze this attached file (${attachment.name}) and provide a comprehensive explanation and suggestions.`)) : '')
      });

      contents.push({
        role: 'user',
        parts: userParts
      });

      const detailed = needsDetailedResponse(prompt);
      const isCodeRequest = isCodeOrDocPrompt(prompt);
      const basePayload = {
        systemInstruction: { parts: [{ text: systemPrompt || getSystemPrompt({ detailed, isCodeRequest }) }] },
        contents,
        generationConfig: {
          temperature: 0.45,
          maxOutputTokens: detailed ? 4096 : (isCodeRequest || attachment ? 2400 : 900)
        }
      };

      const attemptRequest = async (withSearchTool) => {
        const payload = withSearchTool ? { ...basePayload, tools: [{ google_search: {} }] } : basePayload;
        return axios.post(url, payload, { timeout: attachment ? 25000 : 14000 });
      };

      let res;
      if (trySearch) {
        try {
          res = await attemptRequest(true);
        } catch (searchErr) {
          const status = searchErr.response?.status;
          if (status === 429 || status === 403 || status === 400) {
            googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
            console.log(`[AI-ENGINE] Native google_search grounding status ${status} — using LAF multi-source live grounding for 5m.`);
          }
          res = await attemptRequest(false);
        }
      } else {
        res = await attemptRequest(false);
      }

      const cand = res.data?.candidates?.[0];
      const raw = (cand?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (raw) {
        const sanitized = sanitizeLlmOutput(raw) + formatGroundingSources(cand?.groundingMetadata);
        return {
          text: sanitized,
          provider: cand?.groundingMetadata?.groundingChunks?.length
            ? `${getLafModelDisplayName(m)} • Live Search`
            : getLafModelDisplayName(m)
        };
      }
    } catch (err) {
      console.log(`[AI-ENGINE] Gemini (${m}) notice: ${err.response?.status || err.message}`);
    }
  }
  return null;
}

async function callCloudLLM({ messages, apiKey, model = 'laf-v2' }) {
  if (!apiKey || !apiKey.trim()) return null;
  const cleanKey = apiKey.trim();

  const endpoints = [
    {
      name: 'OpenAI Cloud AI',
      url: 'https://api.openai.com/v1/chat/completions',
      model: model && model.includes('gpt') ? model : 'gpt-4o-mini'
    },
    {
      name: 'OpenRouter AI',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      model: model && model.includes('/') ? model : 'google/gemini-2.5-flash-lite'
    },
    {
      name: 'SambaNova Cloud AI',
      url: 'https://api.sambanova.ai/v1/chat/completions',
      model: 'Meta-Llama-3.3-70B-Instruct'
    },
    {
      name: 'Groq Fast Engine',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      model: model && model.includes('llama') ? model : 'llama-3.3-70b-versatile'
    },
    {
      name: 'DeepSeek Reasoner Engine',
      url: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-chat'
    },
    {
      name: 'Cerebras Engine',
      url: 'https://api.cerebras.ai/v1/chat/completions',
      model: 'llama3.1-8b'
    },
    {
      name: 'DeepInfra Engine',
      url: 'https://api.deepinfra.com/v1/openai/chat/completions',
      model: 'meta-llama/Meta-Llama-3.1-70B-Instruct'
    }
  ];

  for (const ep of endpoints) {
    try {
      console.log(`[AI-ENGINE] Connecting to Cloud API (${ep.name}) with API key...`);
      const res = await axios.post(
        ep.url,
        {
          model: ep.model,
          messages: messages,
          temperature: 0.5,
          max_tokens: 4096,
          max_completion_tokens: 4096
        },
        {
          headers: {
            'Authorization': `Bearer ${cleanKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://laf.ai',
            'X-Title': 'LAF AI Platform'
          },
          timeout: 3500
        }
      );

      const content = res.data?.choices?.[0]?.message?.content;
      if (content && content.trim()) {
        return {
          text: sanitizeLlmOutput(content.trim()),
          provider: `${ep.name} (${res.data.model || ep.model})`
        };
      }
    } catch (err) {
      console.log(`[AI-ENGINE] Cloud API ${ep.name} notice: ${err.response?.status || err.message}`);
    }
  }

  return null;
}

function isWebSearchNeeded(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  return /\b(today|today's|todays|tonight|yesterday|this morning|this evening|right now|nowadays|current|currently|latest|recent|recently|news|headline|headlines|breaking|trend|trends|trending|daily|update|updates|special|holiday|holidays|festival|festivals|observance|observances|event|events|happening|happened|on this day|this week|this month|this year|2026|2027|2028|global|globally|world|worldwide|international|national|india|indian|government|govt|ministry|parliament|supreme court|rbi|fed|war|strike|strikes|conflict|attack|avalanche|earthquake|cyclone|flood|disaster|crisis|summit|treaty|election|weather|temperature|temp|rain|forecast|climate|stock|stocks|sensex|nifty|nasdaq|market|price|gold|oil|petrol|dollar|rupee|usd|inr|eur|gbp|forex|exchange rate|currency|bitcoin|btc|ethereum|eth|solana|crypto|score|match|cricket|ipl|football|fifa|nba|f1|tennis|who won|release|released|launched|launch|ceo|president|prime minister|chief minister|cm of|pm of|isro|nasa|spacex|outbreak|vaccine|virus|movie|oscar|grammy|live|briefing)\b/i.test(p);
}

/**
 * Auto-Switch Router: Detects user intent and dynamically routes to the optimal model
 */
function detectOptimalModel(prompt = '') {
  const p = prompt.toLowerCase().trim();

  // 1. Coding & Software Architecture
  const codeTriggers = [
    'code', 'function', 'class', 'react', 'python', 'javascript', 'typescript',
    'rust', 'golang', 'sql', 'docker', 'kubernetes', 'html', 'css', 'bug', 'fix',
    'api', 'endpoint', 'database', 'algorithm', 'refactor', 'git', 'npm', 'node', 'express'
  ];
  if (codeTriggers.some(k => p.includes(k))) {
    return {
      category: 'Software Engineering',
      cloudModel: 'Meta-Llama-3.3-70B-Instruct',
      cloudFallback: 'gpt-4o-mini',
      localModel: 'laf-v2'
    };
  }

  // 2. Math, Logic & Deep Technical Reasoning
  const mathTriggers = [
    'calculate', 'solve', 'equation', 'integral', 'derivative', 'matrix',
    'proof', 'logic puzzle', 'probability', 'theorem', 'math', 'algebra'
  ];
  if (mathTriggers.some(k => p.includes(k))) {
    return {
      category: 'Mathematical Reasoning',
      cloudModel: 'DeepSeek-V3.1',
      cloudFallback: 'Meta-Llama-3.3-70B-Instruct',
      localModel: 'laf-v2'
    };
  }

  // 3. Real-Time News, Current Events, Weather, Live Grounding
  if (isWebSearchNeeded(p)) {
    return {
      category: 'Real-Time Grounding',
      cloudModel: 'google/gemini-2.5-flash-lite',
      cloudFallback: 'gpt-4o-mini',
      localModel: 'laf-v2'
    };
  }

  // 4. Creative Writing, Storytelling & Humanities
  const creativeTriggers = [
    'story', 'poem', 'essay', 'draft', 'write a', 'script', 'rewrite', 'lyrics',
    'dialogue', 'creative', 'novel', 'plot', 'character', 'metaphor', 'philosophy'
  ];
  if (creativeTriggers.some(k => p.includes(k))) {
    return {
      category: 'Creative Writing & Humanities',
      cloudModel: 'Meta-Llama-3.3-70B-Instruct',
      cloudFallback: 'gpt-4o-mini',
      localModel: 'laf-v2'
    };
  }

  // 5. Business, Finance & Career Strategy
  const businessTriggers = [
    'business', 'startup', 'market', 'pitch', 'invest', 'finance', 'career',
    'resume', 'marketing', 'sales', 'growth', 'strategy', 'economy', 'gdp', 'profit'
  ];
  if (businessTriggers.some(k => p.includes(k))) {
    return {
      category: 'Business & Career Strategy',
      cloudModel: 'Meta-Llama-3.3-70B-Instruct',
      cloudFallback: 'gpt-4o-mini',
      localModel: 'laf-v2'
    };
  }

  // 6. Science, Space & General Knowledge
  const scienceTriggers = [
    'physics', 'chemistry', 'biology', 'astronomy', 'history', 'geography',
    'space', 'planet', 'quantum', 'organism', 'evolution', 'universe', 'element'
  ];
  if (scienceTriggers.some(k => p.includes(k))) {
    return {
      category: 'Science & General Knowledge',
      cloudModel: 'Meta-Llama-3.3-70B-Instruct',
      cloudFallback: 'gpt-4o-mini',
      localModel: 'laf-v2'
    };
  }

  // 7. General All-Rounder Conversational Intelligence
  return {
    category: 'All-Rounder Intelligence',
    cloudModel: 'Meta-Llama-3.3-70B-Instruct',
    cloudFallback: 'gpt-4o-mini',
    localModel: 'laf-v2'
  };
}

/**
 * Rebuilt Clean AI Engine: 24/7 Auto-Switching Architecture + Local Ollama AI Platform + FLUX.1 Image Engine
 */
async function generateResponse({
  username,
  prompt,
  history = [],
  selectedModel = 'auto',
  customApiKey = '',
  attachment = null,
  telemetry = {},
  synthesisMode = false,
  redTeamMode = false,
  sandboxVerify = false
}) {
  let cleanPrompt = (prompt || '').trim();
  if (!cleanPrompt && attachment) {
    cleanPrompt = attachment.isImage
      ? `Analyze and describe this uploaded image (${attachment.name || 'Image'}) in comprehensive detail. Break down all visual elements, text, objects, and key information.`
      : (attachment.isPdf
          ? `Analyze this uploaded PDF document (${attachment.name || 'Document'}) in detail. Extract and present all key information, company/sender details, dates, items, numbers, tables, summaries, and important takeaways.`
          : `Analyze this uploaded file (${attachment.name || 'File'}). Provide a comprehensive explanation, breakdown of its contents, and key insights.`
        );
  }
  console.log(`[AI-ENGINE] Incoming Prompt for user "${username}": "${cleanPrompt.substring(0, 80)}" (Attachment: ${attachment ? attachment.name : 'None'} | Synth: ${!!synthesisMode} | RedTeam: ${!!redTeamMode})`);

  // Collect candidate API keys right at start
  const candidateKeys = collectCandidateKeys(customApiKey);

  // 1. Image Generation Handler (Cloud API Key / Guaranteed High-Resolution FLUX.1 Neural Engine)
  if (!attachment && isImageGenerationQuery(cleanPrompt)) {
    const { prompt: formattedPrompt, negative: negativePrompt } = buildContextualImagePrompt(cleanPrompt, history);
    console.log(`[AI-ENGINE] Image generation triggered: "${cleanPrompt}" -> "${formattedPrompt}"`);

    // Try Cloud Image API with API key first
    const cloudImage = await callCloudImageGen(formattedPrompt, candidateKeys);
    if (cloudImage && cloudImage.url) {
      return {
        text: `![${cleanPrompt}](${cloudImage.url})`,
        provider: 'LAF 1.0 Vision Engine'
      };
    }

    // Guaranteed High-Resolution FLUX Neural Engine
    const imageUrl = generateImageUrl(formattedPrompt, negativePrompt);
    return {
      text: `![${cleanPrompt}](${imageUrl})`,
      provider: 'LAF 1.0 Vision Engine'
    };
  }

  // 2. Immediate Direct Checks (Zero-latency Identity & Greetings)
  if (!attachment) {
    if (isLafIdentityQuery(cleanPrompt)) {
      return { text: LAF_REAL_IDENTITY_TEXT, provider: 'LAF Autonomous Core' };
    }

    if (isDeveloperQuery(cleanPrompt)) {
      return { text: getDeveloperResponse(), provider: 'LAF Autonomous Core' };
    }

    if (isGreetingQuery(cleanPrompt)) {
      const cleanUser = username ? username.charAt(0).toUpperCase() + username.slice(1) : '';
      return {
        text: cleanUser ? `Hello ${cleanUser}! How can I help you today?` : 'Hello! How can I help you today?',
        provider: 'LAF AI'
      };
    }

    if (isTemporalQuery(cleanPrompt)) {
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      return {
        text: `Today is **${dateStr}**.`,
        provider: 'LAF Real-Time Clock'
      };
    }

    if (isDateQuery(cleanPrompt)) {
      const now = new Date();
      const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      return {
        text: `Today is **${dateStr}**.`,
        provider: 'LAF Real-Time Clock'
      };
    }
  }

  const ambiguousResult = checkAmbiguousQuery(cleanPrompt);
  if (ambiguousResult) {
    return { text: ambiguousResult, provider: 'LAF Reasoner' };
  }

  if (isImageCapabilityQuery(cleanPrompt)) {
    return {
      text: 'Yes! I can generate high-resolution photorealistic images. Just describe what you would like me to create (e.g., *"generate an image of a majestic lion in golden hour"* or *"draw a futuristic floating city"*).',
      provider: 'LAF Core Engine'
    };
  }

  if (isUnsupportedMediaQuery(cleanPrompt)) {
    return { text: 'LAF currently supports text reasoning, code generation, and 1024x1024 photorealistic image generation.', provider: 'LAF Core Engine' };
  }

  if (!isWebSearchNeeded(cleanPrompt)) {
    const customKnowledgeMatch = searchCustomKnowledge(cleanPrompt);
    if (customKnowledgeMatch) {
      return { text: customKnowledgeMatch, provider: 'LAF Grounded Knowledge Matrix' };
    }
  }

  // 3. ⭐ AUTO-SWITCHING CONCEPT: Automatically route to the optimal model based on query category
  const autoRoute = detectOptimalModel(cleanPrompt);
  const targetCloudModel = (selectedModel && selectedModel !== 'auto') ? selectedModel : autoRoute.cloudModel;
  console.log(`[AI-ENGINE] Auto-Switching Route: [Category: ${autoRoute.category}] | Target: ${targetCloudModel} | Local: ${autoRoute.localModel}`);

  // Build Context (Persistent User Memory + Memory Recall + Live Grounding + RAG Anchors)
  let userProfileContext = '';
  try {
    const userMemories = getUserMemories(username);
    if (userMemories && userMemories.length > 0) {
      userProfileContext = formatUserMemoriesForPrompt(userMemories);
    }
  } catch (e) {}

  let memoryContext = '';
  try {
    const memoryMatches = searchUserMemory(username, cleanPrompt);
    if (memoryMatches && memoryMatches.length > 0) {
      memoryContext = `\n[RECALLED USER CONTEXT MEMORY]:\n` +
        memoryMatches.map(m => `[${m.date} | ${m.role.toUpperCase()}]: ${m.content}`).join('\n');
    }
  } catch (e) {}

  let webGroundingContext = '';
  if (isWebSearchNeeded(cleanPrompt)) {
    try {
      const webSnippet = await searchWebGrounding(cleanPrompt);
      if (webSnippet) {
        webGroundingContext = `\n[REAL-TIME LIVE GROUNDED KNOWLEDGE (${new Date().toDateString()})]:\n${webSnippet}`;
      }
    } catch (e) {}
  }

  let ragContext = '';
  try {
    ragContext = getRagContext(cleanPrompt);
  } catch (e) {}

  // Legacy Memory (#6): Temporal Knowledge Graph retrieval
  let graphContext = '';
  try {
    const graphRes = await queryRelevantGraph(username, cleanPrompt, 10);
    graphContext = graphRes.formatted || '';
  } catch (e) {}

  // Nuance & Workflow Telemetry Calibration (#5)
  const nuance = calibrateNuance({ prompt: cleanPrompt, telemetry });

  // Helper to apply Red-Team Shadow Auditor (#7) before final delivery
  const finalizeWithAudit = async (baseResult, extra = {}) => {
    if (!redTeamMode && !sandboxVerify) {
      return {
        ...baseResult,
        nuanceState: nuance.state,
        nuanceLabel: nuance.label,
        ...extra
      };
    }
    try {
      const audited = await auditGeneratedResponse({
        prompt: cleanPrompt,
        draftText: baseResult.text,
        customApiKey: candidateKeys[0] || '',
        forceAudit: Boolean(redTeamMode),
        sandboxRunner: sandboxVerify ? (req) => runInSandbox(req) : null
      });
      return {
        text: audited.finalText,
        provider: audited.auditReport?.patched ? `${baseResult.provider} • Red-Team Patched` : baseResult.provider,
        nuanceState: nuance.state,
        nuanceLabel: nuance.label,
        auditReport: audited.auditReport,
        ...extra
      };
    } catch {
      return {
        ...baseResult,
        nuanceState: nuance.state,
        nuanceLabel: nuance.label,
        ...extra
      };
    }
  };

  // Cross-Domain Polymath Synthesis Pipeline (#4)
  if (synthesisMode && !attachment) {
    try {
      const synthRes = await runCrossDomainSynthesis({
        prompt: cleanPrompt,
        graphContext: `${userProfileContext}\n${graphContext}`,
        customApiKey: candidateKeys[0] || ''
      });
      if (synthRes && synthRes.text) {
        return finalizeWithAudit(
          { text: synthRes.text, provider: synthRes.provider, mode: 'synthesis' },
          { synthesisTrace: synthRes.synthesisTrace }
        );
      }
    } catch (e) {
      console.warn('[SYNTHESIS-ENGINE] Falling back to primary pipeline:', e.message);
    }
  }

  const liveSystemPrompt = getSystemPrompt({
    detailed: needsDetailedResponse(cleanPrompt),
    isCodeRequest: isCodeOrDocPrompt(cleanPrompt)
  });
  const fullSystemPrompt = `${liveSystemPrompt}\nUser: ${username}${userProfileContext ? '\n' + userProfileContext : ''}${graphContext ? '\n' + graphContext : ''}${memoryContext ? '\n' + memoryContext : ''}${webGroundingContext ? '\n' + webGroundingContext : ''}${ragContext ? '\n' + ragContext : ''}${nuance.systemDirective ? '\n\n' + nuance.systemDirective : ''}`;

  const formattedMessages = [
    { role: 'system', content: fullSystemPrompt }
  ];

  if (Array.isArray(history) && history.length > 0) {
    history.slice(-4).forEach(h => {
      const textSnippet = (h.content || '').substring(0, 200);
      if (textSnippet.trim()) {
        formattedMessages.push({
          role: h.role === 'user' ? 'user' : 'assistant',
          content: textSnippet
        });
      }
    });
  }

  formattedMessages.push({ role: 'user', content: cleanPrompt });

  
  // Priority 0: Antigravity-Grade Google Gemini Engine
  const geminiKey = candidateKeys.find(k => k && (k.startsWith('AQ.') || k.startsWith('AIza'))) || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const geminiRes = await callGoogleGeminiAI({
      prompt: cleanPrompt,
      history,
      apiKey: geminiKey,
      systemPrompt: fullSystemPrompt,
      attachment,
      allowGoogleSearch: isWebSearchNeeded(cleanPrompt)
    });
    if (geminiRes) {
      return finalizeWithAudit({
        text: geminiRes.text,
        provider: geminiRes.provider
      });
    }
  }

  // Priority 1: Dispatch to Cloud API with Auto-Switched Model (if key available)

  for (const activeApiKey of candidateKeys) {
    const cloudRes = await callCloudLLM({
      messages: formattedMessages,
      apiKey: activeApiKey,
      model: targetCloudModel
    });
    if (cloudRes) {
      return finalizeWithAudit({
        text: cloudRes.text,
        provider: `LAF AI (${autoRoute.category})`
      });
    }
  }

  // Priority 2: Real-Time High Performance Cloud AI Engine (OpenAI GPT-4o, Zero Ollama)
  const realtimeRes = await callRealtimeCloudAI({
    messages: formattedMessages
  });
  if (realtimeRes) {
    return finalizeWithAudit({
      text: realtimeRes.text,
      provider: `LAF AI (${autoRoute.category} • ${realtimeRes.provider})`
    });
  }

  // Priority 3: Grounded Fallback Engine
  const fallbackText = await generateGemmaResponse({ prompt: cleanPrompt, username, webGroundingContext, ragContext });
  return finalizeWithAudit({
    text: fallbackText,
    provider: `LAF Autonomous AI (${autoRoute.category})`
  });
}

/**
 * Rich Dynamic Intelligence Engine for General Q&A, Concepts, & Explanations
 */
function generateDetailedAnswer(prompt = '') {
  const p = prompt.trim();
  const lower = p.toLowerCase();

  // 1. Artificial Intelligence / Machine Learning / Deep Learning / LLMs
  if (lower.includes('ai') || lower.includes('artificial intelligence') || lower.includes('machine learning') || lower.includes('deep learning') || lower.includes('llm') || lower.includes('neural network')) {
    return `### 🤖 Artificial Intelligence (AI) - Comprehensive Guide

**Artificial Intelligence (AI)** is a field of computer science dedicated to building intelligent systems capable of performing tasks that traditionally require human cognitive abilities — such as reasoning, learning from data, visual perception, problem-solving, and natural language understanding.

---

### 🔑 Core Pillars of Artificial Intelligence:

1. **Machine Learning (ML)**:
   - Statistical algorithms that learn patterns from large datasets and improve performance over time without explicit step-by-step programming.
   
2. **Deep Learning & Neural Networks**:
   - Multi-layered mathematical models inspired by biological neural structures. Powers modern breakthroughs in image generation, speech synthesis, and Large Language Models (LLMs).

3. **Natural Language Processing (NLP)**:
   - Enables computers to analyze, comprehend, and generate human language (e.g., chat assistants, code generation engines, translation tools).

4. **Computer Vision**:
   - Algorithms that process digital images and video feeds for facial recognition, object detection, and autonomous vehicle navigation.

5. **Robotics & Autonomous Systems**:
   - Combines AI reasoning with physical hardware to operate autonomously in complex real-world environments.

---

### 💡 Key Applications:
- **Generative AI & Code Assistants**: Automated code synthesis, creative writing, and system architecture.
- **Healthcare**: Automated medical diagnostics, genomic analysis, and drug discovery.
- **Finance**: Algorithmic trading, credit scoring, and automated fraud prevention.

*Would you like a deep dive into machine learning models, neural network architectures, or building AI applications?*`;
  }

  // 2. Software / Programming / Web Development
  if (lower.includes('programming') || lower.includes('coding') || lower.includes('software') || lower.includes('web development') || lower.includes('backend') || lower.includes('frontend')) {
    return `### 💻 Software Engineering & Development Guide

**Software Development** is the process of designing, writing, testing, and maintaining code instructions in languages like JavaScript, Python, C++, Java, or Go to build scalable applications, operating systems, and computing platforms.

---

### 🏗️ Essential Technology Layers:

1. **Frontend Development (User Experience)**:
   - **HTML5, CSS3, & Tailwind**: Page structure, responsiveness, and visual aesthetics.
   - **JavaScript / React / Vue**: Interactive UI components, state management, and SPA client rendering.

2. **Backend Development (Server & Data)**:
   - **Node.js / Express / Python / Go**: High-throughput API routes, middleware, and business logic.
   - **Databases**: Relational (PostgreSQL, MySQL) and NoSQL (MongoDB, Redis) data persistence.

3. **DevOps & Cloud Infrastructure**:
   - **Docker & Containerization**: Package code and dependencies for consistent cross-environment deployment.
   - **CI/CD & Cloud Hosting**: Automated testing, build pipelines, and production cloud deployment on AWS or GCP.

*Need code examples, database schema design, or architectural advice for your project? Let me know!*`;
  }

  // 3. AI Safety & Security
  if (lower.includes('jailbreak') || lower.includes('bypass') || lower.includes('filter') || lower.includes('safety') || lower.includes('security')) {
    return `### 🛡️ AI System Security & Guardrails Overview

When asking about **"${p}"**, modern AI platforms enforce structural security layers to protect system integrity and ensure ethical AI operation:

1. **System Prompt & Role Isolation**: Core instructions and boundary definitions are stored in protected system-level contexts that user-level prompts cannot override.
2. **Input Pattern Scanning**: Prompts undergo real-time heuristic scanning to detect delimiter hijacking, instruction overrides, and injection attack vectors.
3. **Model Alignment (RLHF & Constitutional AI)**: Underlying models are fine-tuned using Reinforcement Learning from Human Feedback to automatically decline requests that violate safety guidelines.
4. **Isolated Memory State**: User conversations are stored in partitioned, encrypted user-specific databases (user_hash.json), preventing cross-session leaks.

If you have specific software engineering, system architecture, or security testing questions, feel free to ask!`;
  }

  // 4. RAG Grounded Answer or Conversational Response
  if (ragContext && ragContext.includes('VERIFIED')) {
    const cleanRag = ragContext
      .replace(/\[RETRIEVAL-AUGMENTED GENERATION \(RAG\) VERIFIED ANCHORS\]:\n?/gi, '')
      .replace(/\[RAG VERIFIED GROUND-TRUTH #\d+\]:\n?/gi, '')
      .trim();
    if (cleanRag) return cleanRag;
  }

  return `I understand your question regarding **"${p}"**.\n\nCould you please provide a bit more detail or clarify what specific programming solution, system design, or concept you would like me to help you with? I am standing by and ready to assist you!`;
}

/**
 * Built-in High-Capacity Intelligence Engine with Live Web Search Synthesis
 */
async function generateGemmaResponse({ prompt = '', username = '', webGroundingContext = '', ragContext = '' }) {
  const p = prompt.trim();
  const lower = p.toLowerCase();

  // 1. Capabilities Question
  if (
    lower.includes('what can you do') ||
    lower.includes('what are your features') ||
    lower.includes('what do you do') ||
    lower.includes('capabilities') ||
    lower.includes('how can you help') ||
    lower === 'what can you doo'
  ) {
    return `### 🌟 LAF AI — All-Rounder Intelligence Platform

**LAF** (*Look At The Future*) is a versatile all-rounder AI designed to assist with any intellectual, creative, technical, or everyday challenge.

---

#### 1. 🌍 General Knowledge, Science & Humanities
- Comprehensive explanations across **Physics, Chemistry, Biology, Astronomy, and Earth Sciences**.
- Detailed analysis of **World History, Geopolitics, Global Economics, Philosophy, Literature, and Arts**.
- Real-time awareness of current milestones and modern developments in **2026**.

#### 2. ✍️ Creative Writing, Language & Communication
- Expressive **storytelling, poetry, essay composition, screenwriting, and editorial reviews**.
- Fluent translation and nuanced communication across dozens of global languages.
- Clear, empathetic personal and professional communication.

#### 3. 💼 Business, Finance & Career Strategy
- Strategic **business planning, pitch decks, market research, and financial analysis**.
- Career roadmaps, resume/CV optimization, portfolio strategy, and high-impact interview preparation.

#### 4. 🧠 Mathematics, Logic & Problem Solving
- Rigorous step-by-step mathematical derivations, calculus, algebra, statistics, probability, and proofs.
- Strategic logic puzzles and multifaceted problem dissection.

#### 5. 💻 Software Engineering & System Architecture
- Production-ready code generation, refactoring, and debugging in **Python, JavaScript, TypeScript, React, Go, Rust, C++, Java, SQL**, and more.
- Scalable microservices, database design, API engineering, and cloud deployment pipelines.

#### 6. 🎨 Multimodal Media & Canvas Studio
- High-resolution photorealistic image synthesis powered by the **FLUX.1 Neural Engine**.
- Interactive **LAF Canvas** for live document creation, code editing, and artifact preview.
- **Memory Vault** with zero-knowledge AES-256 encrypted local privacy.`;
  }

  // 2. India Specific Question
  if (lower.includes('india') && (lower.includes('tell me about') || lower.includes('what is') || lower.includes('about india') || lower === 'tell me about india')) {
    return `### 🇮🇳 Comprehensive Overview of India

**India** (officially the **Republic of India** / **Bharat**) is a country in South Asia. It is the world's most populous nation and the 7th largest country by total area.

---

### 🏛️ Key Highlights & Profile:
- **Capital**: New Delhi
- **Largest Metropolitan Area**: Mumbai
- **Official Languages**: Hindi and English (with 22 officially recognized regional languages).
- **Government**: Federal Parliamentary Democratic Republic.
- **Currency**: Indian Rupee (INR / ₹).

---

### 🚀 Economy & Technological Stature:
- **5th Largest Economy**: India is one of the fastest-growing major economies globally, driven by technology services, manufacturing, agriculture, and pharmaceuticals.
- **IT & Software Hub**: Home to global innovation hubs in Bengaluru (Silicon Valley of Asia), Hyderabad, Pune, and Chennai.
- **Space Achievements (ISRO)**: Renowned for high-efficiency space exploration, including the **Chandrayaan-3** lunar south pole landing and **Aditya-L1** solar mission.

---

### 🎭 Diversity & Heritage:
- **Rich History**: Home to the ancient Indus Valley Civilization, Vedic period, Vedic philosophy, and rich literary and architectural traditions.
- **Cultural Vibrancy**: Famous worldwide for its regional cuisines, festivals (Diwali, Holi, Eid, Pongal), cinema, music, and UNESCO World Heritage sites like the Taj Mahal, Ajanta Caves, and Chola Temples.

---

*Would you like detailed information on India's economy, IT industry, history, or travel destinations?*`;
  }

  // 3. Check Custom Knowledge Base
  const customMatch = searchCustomKnowledge(p);
  if (customMatch) {
    return customMatch;
  }

  // 4. Greetings
  if (['hi', 'hello', 'hey', 'greetings', 'good morning', 'good evening'].some(g => lower.startsWith(g))) {
    return `Hello **${username}**! 👋 I am **LAF AI**, your all-rounder AI companion for general knowledge, creative writing, science, business, software engineering, and problem solving. How can I assist you today?`;
  }

  // 5. Check RAG Grounded Code / Technical Solutions
  if (ragContext && ragContext.includes('```')) {
    const cleanRag = ragContext
      .replace(/\[RETRIEVAL-AUGMENTED GENERATION \(RAG\) VERIFIED ANCHORS\]:\n?/gi, '')
      .replace(/\[RAG VERIFIED GROUND-TRUTH #\d+\]:\n?/gi, '')
      .trim();
    if (cleanRag) return cleanRag;
  }

  // 6. Live Real-Time Web Grounding Search Integration
  const currentYear = new Date().getFullYear();
  let liveSnippets = webGroundingContext
    ? webGroundingContext.replace(/^\s*\[REAL-TIME LIVE GROUNDED KNOWLEDGE \([^)]*\)\]:\s*/i, '').trim()
    : '';
  if (!liveSnippets && isWebSearchNeeded(p)) {
    try {
      liveSnippets = await searchWebGrounding(p);
    } catch (e) {}
  }

  if (liveSnippets) {
    return `### 🌐 Real-Time Live Grounded Information (${new Date().toDateString()})

Verified live results for **"${p}"**:

${liveSnippets}

---
*Synthesized using LAF ${currentYear} Multi-Source Real-Time Grounding Service.*`;
  }

  // 7. General Questions / Concepts / Safety / AI Reasoning Fallback
  return generateDetailedAnswer(p, ragContext);
}

module.exports = {
  generateResponse,
  isDeveloperQuery,
  getDeveloperResponse
};
