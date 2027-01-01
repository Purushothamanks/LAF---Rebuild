/**
 * LAF Autonomous User Context Memory Engine (Client-Side)
 * Accurately extracts, validates, merges, persists, and recalls personalized
 * user context (identity, role, tech stack, active projects, preferences, facts)
 * with strict false-positive filtering and manual-edit protection.
 */

export const CATEGORIES = {
  IDENTITY: 'identity',
  ROLE: 'role',
  TECH_STACK: 'tech_stack',
  PROJECT: 'project',
  PREFERENCE: 'preference',
  FACT: 'fact'
};

const FALSE_POSITIVE_WORDS = new Set([
  'sorry', 'asking', 'testing', 'trying', 'wondering', 'confused', 'getting',
  'ready', 'happy', 'fine', 'good', 'okay', 'ok', 'here', 'back', 'done', 'sure',
  'curious', 'looking', 'going', 'hoping', 'thinking', 'just', 'not', 'still',
  'really', 'very', 'also', 'new', 'old', 'tired', 'busy', 'free', 'late',
  'early', 'alone', 'stuck', 'lost', 'back', 'building', 'working', 'using',
  'learning', 'studying', 'running', 'having', 'doing', 'making', 'writing',
  'a', 'an', 'the', 'this', 'that', 'it', 'they', 'we', 'he', 'she', 'someone',
  'developer', 'engineer', 'designer', 'student', 'admin', 'user', 'buddy', 'bro'
]);

const JUNK_PROJECT_PHRASES = /\b(not working|broken|crashing|slow|down|bug|buggy|error|failing|stuck|lagging|blank|empty|loading|something|nothing|this|that|it|a project|an app|the app|my app|new project|test)\b/i;

// Known real programming languages, frameworks, databases, cloud & dev tools
const KNOWN_TECH_REGEX = /\b(javascript|typescript|react(?:\s*native|\s*\d+)?|next\.?js(?:\s*\d+)?|vue(?:\.?js)?|angular|svelte|node\.?js|express(?:\.?js)?|nest\.?js|fastify|django|flask|fastapi|python(?:\s*3)?|java|kotlin|swift|dart|flutter|expo|c\+\+|c#|golang|go|rust|zig|php|laravel|ruby|rails|sql|postgresql|postgres|mysql|sqlite|mongodb|redis|supabase|firebase|graphql|rest\s*api|prisma|drizzle|html5?|css3?|tailwind(?:\s*css)?|sass|vite|webpack|docker|kubernetes|k8s|aws|gcp|azure|vercel|netlify|render|linux|arch|ubuntu|git|github|gitlab|three\.?js|webgl|pytorch|tensorflow|scikit-learn|pandas|numpy|langchain|ollama|gemini|openai|streamlit|playwright|cypress|jest|vitest)\b/gi;

function cleanValue(v) {
  return v ? String(v).replace(/^[`"'*•\-\s]+/, '').replace(/[`"'.,!?;:\s]+$/, '').replace(/\s+/g, ' ').trim() : '';
}

function normalizeMemoryKey(category, rawKey = '') {
  const k = String(rawKey || '').trim().toLowerCase();
  if (category === CATEGORIES.IDENTITY && /^(preferred name|candidate name|full name|name|user name)$/.test(k)) {
    return 'Name';
  }
  if (category === CATEGORIES.ROLE && /^(role|role \/ profession|profession|title|position|designation)$/.test(k)) {
    return 'Role / Profession';
  }
  if (category === CATEGORIES.TECH_STACK && /^(primary tech stack|tech stack|skills|technical skills|stack)$/.test(k)) {
    return 'Primary Tech Stack';
  }
  if (category === CATEGORIES.PROJECT && /^(active \/ recent project|active project|current project|project)$/.test(k)) {
    return 'Active Project';
  }
  if (category === CATEGORIES.PREFERENCE && /^(coding & interaction style|preferences?|style|coding style)$/.test(k)) {
    return 'Preferences';
  }
  return cleanValue(rawKey) || 'Fact';
}

function extractRecognizedTechs(text = '') {
  if (!text) return [];
  const matches = text.match(KNOWN_TECH_REGEX) || [];
  const seen = new Set();
  const out = [];
  for (const m of matches) {
    const norm = m.trim().replace(/\s+/g, ' ');
    const lower = norm.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(norm);
    }
  }
  return out;
}

function isValidPersonName(name = '') {
  const clean = cleanValue(name);
  if (!clean || clean.length < 2 || clean.length > 40) return false;
  if (!/^[A-Za-z][A-Za-z.\s'-]{1,39}$/.test(clean)) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  if (words.some((w) => FALSE_POSITIVE_WORDS.has(w.toLowerCase()))) return false;
  if (/(resume|curriculum|vitae|profile|summary|skills|projects|education|experience|contact|email|phone|github|linkedin|india|tamil|chennai|salem|bangalore|mumbai|delhi)/i.test(clean)) {
    return false;
  }
  return true;
}

function isQuestionOrHypothetical(text = '') {
  const t = String(text || '').trim();
  if (!t) return true;
  if (/\?$/.test(t) && !/\b(my name is|i am|i'm|call me|i live in|i work as)\b/i.test(t)) return true;
  if (/^(?:can you|could you|would you|how do i|how to|what is|what are|why is|why does|is it|if i|what if|suppose|pretend|imagine|write|create|build|generate|explain|debug|fix|help)\b/i.test(t)) {
    return true;
  }
  return false;
}

/**
 * Deep resume & profile text parser (strict validation to eliminate garbage entries)
 */
export function parseResumeAndProfile(text = '') {
  if (!text || typeof text !== 'string') return [];
  const clean = text.trim();
  if (clean.length < 20) return [];

  const memories = [];
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 1. EXTRACT NAME
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i];
    if (/^(resume|curriculum vitae|\bcv\b|page \d|contact|profile|portfolio|summary|objective|about)/i.test(line)) continue;
    if (/@|http|\.com|\.in|\+?\d{8}/.test(line)) continue;

    const explicit = line.match(/^(?:name|candidate|full name)\s*[:\-]\s*([A-Za-z.\s'-]{2,40})$/i);
    if (explicit && isValidPersonName(explicit[1])) {
      memories.push({ category: CATEGORIES.IDENTITY, key: 'Name', value: cleanValue(explicit[1]), confidence: 0.96, source: 'resume' });
      break;
    }

    if (i <= 2 && isValidPersonName(line)) {
      const formatted = line.split(/\s+/).map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ');
      memories.push({ category: CATEGORIES.IDENTITY, key: 'Name', value: formatted, confidence: 0.9, source: 'resume' });
      break;
    }
  }

  // 2. EXTRACT ROLE / TITLE
  const roleMatch = clean.match(/(?:role|title|position|designation|current role)\s*[:\-]\s*([A-Za-z0-9_\-\s/&]{3,60})/i);
  if (roleMatch && roleMatch[1]) {
    const r = cleanValue(roleMatch[1].split(/\r?\n/)[0]);
    if (r.length >= 3 && !/\[.*\]/.test(r)) {
      memories.push({ category: CATEGORIES.ROLE, key: 'Role / Profession', value: r, confidence: 0.92, source: 'resume' });
    }
  } else {
    for (let i = 0; i < Math.min(lines.length, 8); i++) {
      const line = lines[i];
      if (/^(?:experience|skills|summary|education|projects|certifications|hi|hello|dear|subject)/i.test(line) || /\[.*\]/.test(line)) continue;
      if (/\b(software|full[- ]?stack|frontend|backend|mobile|web|cloud|devops|data|ai|ml|system)\s*(engineer|developer|architect|scientist|analyst)\b|\b(ui\/ux designer|product manager|student)\b/i.test(line) && line.length < 65) {
        memories.push({ category: CATEGORIES.ROLE, key: 'Role / Profession', value: cleanValue(line), confidence: 0.85, source: 'resume' });
        break;
      }
    }
  }

  // 3. EXTRACT REAL VERIFIED TECHNICAL SKILLS ONLY
  const skillsRegex = /(?:technical skills|skills|technologies|tech stack|core competencies|tools & technologies|languages & frameworks)\s*[:\-]?\s*([\s\S]*?)(?=(?:\r?\n\s*\r?\n|\r?\n(?:experience|education|projects|certifications|work history|internships)\b|$))/i;
  const skillsBlock = clean.match(skillsRegex);
  const detectedTechs = extractRecognizedTechs(skillsBlock ? skillsBlock[1] : clean);
  if (detectedTechs.length >= 2) {
    memories.push({
      category: CATEGORIES.TECH_STACK,
      key: 'Primary Tech Stack',
      value: detectedTechs.slice(0, 18).join(', '),
      confidence: 0.94,
      source: 'resume'
    });
  }

  // 4. EXTRACT LOCATION
  const locMatch = clean.match(/(?:location|based in|city)\s*[:\-]\s*([A-Za-z\s,]{3,45})/i);
  if (locMatch && locMatch[1]) {
    const loc = cleanValue(locMatch[1].split(/\r?\n/)[0]);
    if (loc.length >= 3 && loc.length <= 45) {
      memories.push({ category: CATEGORIES.FACT, key: 'Location', value: loc, confidence: 0.9, source: 'resume' });
    }
  }

  // 5. EXTRACT EMAIL
  const emailMatch = clean.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (emailMatch && emailMatch[1]) {
    memories.push({ category: CATEGORIES.FACT, key: 'Contact Email', value: emailMatch[1], confidence: 0.98, source: 'resume' });
  }

  return memories;
}

/**
 * High-precision conversational fact extractor (strictly avoids false positives).
 * Complex/subtle personal facts are also extracted accurately via Gemini in background.
 */
export function extractUserMemories(text = '', attachmentText = '', attachmentName = '') {
  const hasAttachment = Boolean(attachmentText && attachmentText.trim().length > 20);
  const isResumeLike =
    /(?:resume|curriculum vitae|\bcv\b)/i.test(attachmentName || '') ||
    (hasAttachment && /(?:experience|education|technical skills|projects|work history)/i.test(attachmentText));

  const extracted = isResumeLike ? parseResumeAndProfile(attachmentText || text) : [];

  const cleanText = String(text || '').trim();
  if (!cleanText || cleanText.length < 6 || isQuestionOrHypothetical(cleanText)) {
    return extracted;
  }

  const addMemory = (category, key, value, confidence = 0.88) => {
    const canonKey = normalizeMemoryKey(category, key);
    const val = cleanValue(value);
    if (!val || val.length < 2) return;
    const exists = extracted.find((m) => m.category === category && normalizeMemoryKey(m.category, m.key) === canonKey);
    if (exists) {
      exists.value = val;
      exists.confidence = Math.max(exists.confidence || 0, confidence);
    } else {
      extracted.push({ category, key: canonKey, value: val, confidence, source: 'chat' });
    }
  };

  // 1. NAME — require explicit self-introduction (case-insensitive prefix, capitalized name)
  const namePatterns = [
    /\b(?:[Mm]y name is|[Mm]y name's|[Cc]all me|[Ii] am called|[Ii]'m called)\s+([A-Z][A-Za-z.\s'-]{1,35}?)(?=[,.!?;]|\s+(?:and|from|a|an|i|my)\b|$)/,
    /^(?:hi|hello|hey)[,!\s]+(?:i am|i'm|this is|myself)\s+([A-Z][A-Za-z.\s'-]{1,35}?)(?=[,.!?;]|\s+(?:and|from|a|an|i|my)\b|$)/i
  ];
  for (const regex of namePatterns) {
    const match = cleanText.match(regex);
    if (match && match[1] && isValidPersonName(match[1])) {
      addMemory(CATEGORIES.IDENTITY, 'Name', match[1], 0.94);
      break;
    }
  }

  // 2. ROLE — explicit self-statement ending in a real role noun
  const roleMatch = cleanText.match(/\b(?:i work as|i am|i'm|my role is|my job is)\s+(?:an?\s+|the\s+)?([A-Za-z][A-Za-z0-9\s/-]{1,35}?\b(?:software engineer|full[- ]?stack developer|frontend developer|backend developer|mobile developer|web developer|developer|engineer|architect|designer|student|scientist|manager|consultant|founder|cto|ceo|analyst|devops|freelancer))\b/i);
  if (roleMatch && roleMatch[1]) {
    const val = cleanValue(roleMatch[1]);
    if (!/\b(not|never|if|maybe|was|becoming|want to be|looking for)\b/i.test(cleanText.slice(0, roleMatch.index + 12))) {
      const pretty = val.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      addMemory(CATEGORIES.ROLE, 'Role / Profession', pretty, 0.9);
    }
  }

  // 3. TECH STACK — ONLY keep recognized real tech names (never random prose like "a Samsung phone"!)
  if (/\b(my (?:tech )?stack|i (?:use|code in|work with|specialize in|build with)|we use|our stack)\b/i.test(cleanText)) {
    const techs = extractRecognizedTechs(cleanText);
    if (techs.length > 0) {
      addMemory(CATEGORIES.TECH_STACK, 'Primary Tech Stack', techs.join(', '), 0.9);
    }
  }

  // 4. ACTIVE PROJECT — reject bugs/status complaints like "my app is not working"
  const projectMatch = cleanText.match(/\b(?:i am building|i'm building|i am working on|i'm working on|my (?:active |current )?project is(?: called| named)?|my app is called)\s+(?:an?\s+)?([A-Za-z][A-Za-z0-9_\-\s.]{1,50}?)(?=[,.!?;]|\s+(?:using|with|in|for|on|and|that|which)\b|$)/i);
  if (projectMatch && projectMatch[1]) {
    const val = cleanValue(projectMatch[1]).replace(/^(?:app|application|platform|tool|website|project|saas)\s+(?:called|named)\s+/i, '');
    if (val.length >= 2 && !JUNK_PROJECT_PHRASES.test(val)) {
      addMemory(CATEGORIES.PROJECT, 'Active Project', val, 0.86);
    }
  }

  // 5. PREFERENCES — explicit style/interaction preferences only
  const prefMatch = cleanText.match(/\b(?:i prefer|always (?:use|write|give me|reply in|respond in)|keep (?:your )?(?:answers|responses))\s+([A-Za-z0-9][A-Za-z0-9_\-\s,./]{3,80}?)(?=[.!;]|$)/i);
  if (prefMatch && prefMatch[1]) {
    const val = cleanValue(prefMatch[1]);
    if (val.length >= 4 && !/^(to |it |that |this )/i.test(val)) {
      addMemory(CATEGORIES.PREFERENCE, 'Preferences', val, 0.86);
    }
  }

  // 6. LOCATION / TIMEZONE
  const locMatch = cleanText.match(/\b(?:i am based in|i live in|i'm from|i am located in|my location is|my city is|(?:work|studying|living)(?:\s+as\s+[A-Za-z\s/-]+)?\s+in)\s+([A-Z][A-Za-z\s,]{1,40}?)(?=[,.!?;]|\s+(?:and|working|studying|building)\b|$)/i);
  if (locMatch && locMatch[1]) {
    const val = cleanValue(locMatch[1]);
    if (val.length >= 2 && !FALSE_POSITIVE_WORDS.has(val.toLowerCase())) {
      addMemory(CATEGORIES.FACT, 'Location', val, 0.9);
    }
  }

  return extracted;
}

/**
 * Smart deduplicating merge:
 * - Unifies canonical keys (e.g. "Preferred Name" & "Candidate Name" -> "Name")
 * - NEVER overwrites a user's `source: 'manual'` entry with an auto-learned extraction
 * - Appends unique technologies to `Primary Tech Stack` instead of wiping the old stack
 */
export function mergeUserMemories(existingList = [], newMemories = []) {
  if (!Array.isArray(existingList)) existingList = [];
  if (!Array.isArray(newMemories) || newMemories.length === 0) return existingList;

  const result = existingList.map((m) => ({
    ...m,
    key: normalizeMemoryKey(m.category, m.key)
  }));
  const now = new Date().toISOString();

  for (const item of newMemories) {
    if (!item || !item.key || !item.value) continue;
    const canonKey = normalizeMemoryKey(item.category, item.key);
    const cleanVal = cleanValue(item.value);
    if (!cleanVal || cleanVal.length < 2) continue;

    const existingIdx = result.findIndex(
      (m) => m.category === item.category && normalizeMemoryKey(m.category, m.key).toLowerCase() === canonKey.toLowerCase()
    );

    if (existingIdx !== -1) {
      const existing = result[existingIdx];
      const existingIsManual = existing.source === 'manual';
      const incomingIsManual = item.source === 'manual';

      // Protect manual user edits from being silently overwritten by auto-learning
      if (existingIsManual && !incomingIsManual) {
        continue;
      }

      let finalValue = cleanVal;
      // Merge unique technologies cleanly when auto-updating tech stack
      if (item.category === CATEGORIES.TECH_STACK && !incomingIsManual && existing.value) {
        const merged = [];
        const seen = new Set();
        [...existing.value.split(','), ...cleanVal.split(',')].forEach((t) => {
          const tok = cleanValue(t);
          if (tok && !seen.has(tok.toLowerCase())) {
            seen.add(tok.toLowerCase());
            merged.push(tok);
          }
        });
        finalValue = merged.slice(0, 24).join(', ');
      }

      result[existingIdx] = {
        ...existing,
        key: canonKey,
        value: finalValue,
        confidence: incomingIsManual ? 1 : Math.max(existing.confidence || 0.7, item.confidence || 0.85),
        source: incomingIsManual ? 'manual' : (item.source || existing.source || 'chat'),
        updatedAt: now
      };
    } else {
      result.unshift({
        id: item.id || `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        category: item.category || CATEGORIES.FACT,
        key: canonKey,
        value: cleanVal,
        confidence: item.source === 'manual' ? 1 : (item.confidence || 0.88),
        source: item.source || 'chat',
        createdAt: item.createdAt || now,
        updatedAt: now
      });
    }
  }

  return result;
}

/**
 * Format user context memories into system instructions block
 */
export function formatUserMemoriesForPrompt(memories = []) {
  if (!Array.isArray(memories) || memories.length === 0) return '';

  const lines = memories.map((m) => `- ${m.key}: ${m.value}`);
  return `\n[LEARNED USER CONTEXT MEMORY]:\nVerified facts known about this user:\n${lines.join('\n')}\nUse these naturally to personalize answers (never dump them unprompted or invent facts not listed here).\n`;
}

/**
 * Detect if the user is asking what LAF knows about them
 */
export function isMemoryQuery(prompt = '') {
  if (!prompt || typeof prompt !== 'string') return false;
  const raw = prompt.trim();
  if (!raw || raw.length > 140 || raw.includes('\n')) return false;
  const p = raw.toLowerCase().replace(/[?!.,'"]/g, '');
  if (!p) return false;

  const explicitQueries = [
    'tell about me', 'tell me about me', 'tell me about myself', 'tell about myself',
    'what did you know about me', 'what do you know about me', 'what you know about me',
    'what do u know about me', 'what did u know about me', 'what did you learn about me',
    'what do you remember about me', 'what did you remember about me',
    'what have you learned about me', 'what have you remembered about me',
    'who am i', 'who am i to you', 'do you know me', 'do you remember me',
    'what is my name', 'do you know my name', 'what is my role', 'what is my job',
    'what is my profession', 'what is my tech stack', 'what stack do i use',
    'what is my project', 'what am i building', 'what is my current project',
    'what are my preferences', 'what context do you have on me', 'my context memory',
    'what is in my memory vault', 'what is my resume', 'tell me about my resume',
    'what did you understand about me', 'what do you understand about me',
    'show my profile', 'show my memory', 'about me'
  ];

  if (explicitQueries.some((q) => p === q || p.startsWith(q))) return true;
  if (/\b(?:tell|know|remember|learn|recall|describe|understand)\b.*\b(?:about me|about myself|who i am|my profile|my resume|my background)\b/i.test(p)) return true;
  if (/\bwhat\s+(?:did|do|have)\s+you\s+(?:know|remember|learn|understood|gathered|saved)\s+about\s+me\b/i.test(p)) return true;
  if (/^(?:who\s+am\s+i|about\s+me|my\s+profile|my\s+details|my\s+background)\b/i.test(p)) return true;

  return false;
}

export function isMemoryDeleteQuery(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim().replace(/[?!.,]/g, '');
  return [
    'forget my project', 'forget my tech stack', 'forget my name',
    'forget who i am', 'clear my memory', 'forget everything about me',
    'delete my memory', 'wipe my context memory'
  ].some((t) => p.includes(t));
}

export function scanHistoryForUserMemories(conversations = []) {
  if (!Array.isArray(conversations) || conversations.length === 0) return [];
  let recovered = [];
  for (const conv of conversations) {
    if (!Array.isArray(conv.messages)) continue;
    for (const msg of conv.messages) {
      if (msg.role === 'user') {
        const found = extractUserMemories(msg.content || '', msg.attachment?.textContent || '', msg.attachment?.name || '');
        if (found.length > 0) recovered = mergeUserMemories(recovered, found);
      }
    }
  }
  return recovered;
}

export function buildMemoryRecallResponse(memories = [], username = 'User') {
  if (!Array.isArray(memories) || memories.length === 0) {
    return `I don't have any saved personal context for **@${username}** yet. Share your name, role, stack, or project anytime — or add entries directly in your **Memory Vault**.`;
  }

  const categoryIcons = {
    [CATEGORIES.IDENTITY]: '👤',
    [CATEGORIES.ROLE]: '💼',
    [CATEGORIES.TECH_STACK]: '⚡',
    [CATEGORIES.PROJECT]: '🚀',
    [CATEGORIES.PREFERENCE]: '⚙️',
    [CATEGORIES.FACT]: '📌'
  };

  const listItems = memories.map((m) => `${categoryIcons[m.category] || '🔹'} **${m.key}**: ${m.value}`).join('\n');
  return `Here's what I currently know about you (**@${username}**):\n\n${listItems}\n\n*You can edit, add, or delete any item in your **Memory Vault**.*`;
}
