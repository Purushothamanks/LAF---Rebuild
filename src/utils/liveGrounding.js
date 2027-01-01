/**
 * LAF Real-Time Live Grounding Engine (Client-Side, Zero-Key, CORS-Safe)
 * Fetches live daily holidays/observances, Google News headlines (region-aware),
 * Wikimedia daily featured feed, and HackerNews tech/AI trends directly in the browser.
 */

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const HOLIDAY_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const memoryCache = new Map();

function getCached(key, ttlMs = CACHE_TTL_MS) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttlMs) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  memoryCache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchJsonWithTimeout(url, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function stripHtml(text = '') {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes exact current local date, time, timezone, locale, and region hint.
 * Always called fresh per request — never cached or hardcoded.
 */
export function getTemporalContext() {
  const now = new Date();
  let timeZone = 'UTC';
  let locale = 'en-US';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    locale = (typeof navigator !== 'undefined' && navigator.language) || Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  } catch {}

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);

  const getPart = (type) => parts.find((p) => p.type === type)?.value || '';
  const year = Number(getPart('year')) || now.getFullYear();
  const month = getPart('month') || String(now.getMonth() + 1).padStart(2, '0');
  const day = getPart('day') || String(now.getDate()).padStart(2, '0');
  const isoDate = `${year}-${month}-${day}`;

  const dateStr = now.toLocaleDateString('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });

  const timeStr = now.toLocaleTimeString('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  const weekday = now.toLocaleDateString('en-US', { timeZone, weekday: 'long' });

  const isIndia = /kolkata|calcutta|india/i.test(timeZone) || /-IN$/i.test(locale);
  const regionCode = isIndia ? 'IN' : 'US';
  const regionLabel = isIndia ? 'India' : 'Global';

  return {
    now,
    isoDate,
    dateStr,
    timeStr,
    weekday,
    year,
    month,
    day,
    timeZone,
    locale,
    regionCode,
    regionLabel
  };
}

/**
 * Returns true if the prompt asks for current/daily/real-time info, news, trends, or today's events.
 */
export function needsLiveDailyContext(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  if (!p) return false;
  return /\b(today|today's|todays|tonight|right now|nowadays|current|currently|latest|recent|recently|news|headline|headlines|breaking|trend|trends|trending|daily|update|updates|special|holiday|holidays|festival|festivals|observance|observances|event|events|happening|happened|on this day|this week|this month|this year|2027|2028|weather|stock|price|score|who won|election|release|launched|ceo|president|prime minister|chief minister|cm of|pm of|live)\b/i.test(p);
}

/**
 * Returns true only when the user EXPLICITLY requests a long/detailed/document-style answer.
 * Default is FALSE so LAF gives short, simple, direct answers instead of 2-page essays.
 */
export function needsDetailedResponse(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  if (!p) return false;
  return /\b(in detail|detailed|explain thoroughly|deep dive|step by step|step-by-step|full guide|complete guide|comprehensive|elaborate|long answer|essay|report|document|specification|give me as doc|generate a doc|create a doc|canvas|blueprint|architecture|roadmap|full tutorial|everything about)\b/i.test(p);
}

/**
 * Returns true if the prompt is specifically asking about what's special / holidays / events today.
 */
export function isTodaySpecialQuery(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  return /\b(special today|today special|today's special|what'?s special|holiday today|holidays today|today'?s holiday|observance|on this day|happened today|festival today|day is it today|day today|celebrate today|celebrated today)\b/i.test(p);
}

/**
 * Extracts a concise search topic from a live news/info query for Google News RSS / HN search.
 */
function extractLiveSearchTopic(prompt = '') {
  const cleaned = String(prompt || '')
    .toLowerCase()
    .replace(/[?!.,'"]/g, ' ')
    .replace(/\b(hey|buddy|bro|laf|please|tell me|give me|what is|what are|whats|the|about|today|todays|latest|recent|news|updates|update|trending|trend|trends|in|on|of|for|me|right now|current|breaking|some|any|can you|show|headline|headlines|special|daily|info)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned.slice(0, 60) : '';
}

/**
 * Fetches today's real holidays, observances, and notable "On This Day" highlights from Wikimedia.
 */
export async function fetchTodayObservances(temporal = getTemporalContext()) {
  const key = `holidays_${temporal.isoDate}`;
  const cached = getCached(key, HOLIDAY_CACHE_TTL_MS);
  if (cached) return cached;

  const [holidaysData, selectedData] = await Promise.all([
    fetchJsonWithTimeout(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${temporal.month}/${temporal.day}`, 3500),
    fetchJsonWithTimeout(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/${temporal.month}/${temporal.day}`, 3500)
  ]);

  const holidays = (holidaysData?.holidays || [])
    .map((h) => stripHtml(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
    .filter((t) => t && t.length > 3 && t.length < 140)
    .slice(0, 8);

  const events = (selectedData?.selected || [])
    .sort((a, b) => (b.year || 0) - (a.year || 0))
    .slice(0, 4)
    .map((e) => `${e.year}: ${stripHtml(e.text).slice(0, 140)}`);

  const result = { dateStr: temporal.dateStr, holidays, events };
  if (holidays.length || events.length) setCached(key, result);
  return result;
}

/**
 * Fetches live Google News headlines (region-aware via rss2json, zero API key).
 */
export async function fetchGoogleNewsHeadlines({ query = '', regionCode = 'IN', limit = 6 } = {}) {
  const q = String(query || '').trim();
  const key = `gnews_${regionCode}_${q.toLowerCase()}`;
  const cached = getCached(key);
  if (cached) return cached;

  const rssUrl = q
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-${regionCode}&gl=${regionCode}&ceid=${regionCode}:en`
    : `https://news.google.com/rss?hl=en-${regionCode}&gl=${regionCode}&ceid=${regionCode}:en`;

  const data = await fetchJsonWithTimeout(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`, 3500);
  if (!data || data.status !== 'ok' || !Array.isArray(data.items)) return [];

  const items = data.items.slice(0, limit).map((item, idx) => ({
    id: `gnews_${idx}_${item.guid || item.link || idx}`,
    title: stripHtml(item.title || ''),
    description: stripHtml(item.description || '').slice(0, 200),
    url: item.link || '',
    source: item.author || (String(item.title || '').includes(' - ') ? String(item.title).split(' - ').pop().trim() : 'Google News'),
    pubDate: item.pubDate || '',
    category: 'WORLD NEWS'
  })).filter((i) => i.title);

  if (items.length) setCached(key, items);
  return items;
}

/**
 * Fetches Wikimedia daily featured feed (live news + on this day + featured article).
 */
export async function fetchWikimediaDailyFeed(temporal = getTemporalContext()) {
  const key = `wikifeed_${temporal.isoDate}`;
  const cached = getCached(key);
  if (cached) return cached;

  const data = await fetchJsonWithTimeout(
    `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${temporal.year}/${temporal.month}/${temporal.day}`,
    3500
  );
  if (!data) return null;

  const news = (data.news || []).slice(0, 5).map((n, idx) => ({
    id: `wikinews_${idx}_${temporal.isoDate}`,
    title: stripHtml(n.story || '').slice(0, 140),
    description: stripHtml(n.links?.[0]?.extract || n.story || '').slice(0, 220),
    url: n.links?.[0]?.content_urls?.desktop?.page || '',
    source: 'Wikimedia In The News',
    category: 'WORLD NEWS'
  })).filter((i) => i.title);

  const featuredArticle = data.tfa
    ? {
        id: `wikitfa_${temporal.isoDate}`,
        title: `Featured Today: ${stripHtml(data.tfa.titles?.normalized || data.tfa.title || '')}`,
        description: stripHtml(data.tfa.extract || '').slice(0, 220),
        url: data.tfa.content_urls?.desktop?.page || '',
        source: 'Wikipedia Today',
        category: 'SCIENCE'
      }
    : null;

  const onThisDay = (data.onthisday || []).slice(0, 3).map((e, idx) => ({
    id: `wikiotd_${idx}_${temporal.isoDate}`,
    title: `${e.year}: ${stripHtml(e.text || '').slice(0, 110)}`,
    description: stripHtml(e.pages?.[0]?.extract || e.text || '').slice(0, 200),
    url: e.pages?.[0]?.content_urls?.desktop?.page || '',
    source: 'On This Day',
    category: 'TODAY & HISTORY'
  }));

  const result = { news, featuredArticle, onThisDay };
  setCached(key, result);
  return result;
}

/**
 * Fetches live top tech/AI stories from HackerNews (CORS *, zero key).
 */
export async function fetchHackerNewsTop({ query = '', limit = 6 } = {}) {
  const q = String(query || '').trim();
  const key = `hn_${q.toLowerCase()}_${limit}`;
  const cached = getCached(key);
  if (cached) return cached;

  if (q) {
    const data = await fetchJsonWithTimeout(
      `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=${limit}`,
      3000
    );
    const items = (data?.hits || []).map((h) => ({
      id: `hn_${h.objectID}`,
      title: stripHtml(h.title || ''),
      description: `Live story (${h.points || 0} pts • ${h.num_comments || 0} comments) posted ${h.created_at ? new Date(h.created_at).toLocaleDateString() : 'recently'}.`,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      source: 'Hacker News',
      category: 'AI & TECH'
    })).filter((i) => i.title);
    if (items.length) setCached(key, items);
    return items;
  }

  const ids = await fetchJsonWithTimeout('https://hacker-news.firebaseio.com/v0/topstories.json', 3000);
  if (!Array.isArray(ids) || !ids.length) return [];

  const stories = await Promise.all(
    ids.slice(0, limit).map((id) => fetchJsonWithTimeout(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, 2500))
  );

  const items = stories
    .filter((s) => s && s.title)
    .map((s) => ({
      id: `hn_${s.id}`,
      title: stripHtml(s.title),
      description: `Top tech story with ${s.score || 0} points and ${s.descendants || 0} comments.`,
      url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
      source: 'Hacker News',
      category: 'AI & TECH'
    }));

  if (items.length) setCached(key, items);
  return items;
}

/**
 * Builds a compact real-time grounding block to inject into LLM prompts for live/daily queries.
 * Total budget capped by parallel 3.5s timeouts so response speed stays fast.
 */
export async function buildLiveGroundingContext(prompt = '', temporal = getTemporalContext()) {
  if (!needsLiveDailyContext(prompt)) return '';

  const p = String(prompt || '').toLowerCase();
  const wantHolidays = isTodaySpecialQuery(prompt) || /\btoday\b|\bdate\b|\bholiday\b|\bfestival\b|\bspecial\b/.test(p);
  const wantNews = /\bnews\b|\blatest\b|\bbreaking\b|\btrend|\btrends\b|\bupdate|\bheadline|\bhappening\b|\bcurrent\b|\brecent\b|\bwho won\b|\bprice\b|\bstock\b|\bweather\b|\bscore\b|\belection\b|\blaunch|\brelease/.test(p);
  const wantTech = /\bai\b|\btech\b|\bgemini\b|\bopenai\b|\bclaude\b|\bllm\b|\bcoding\b|\bsoftware\b|\bchip\b|\bgpu\b|\bstartup\b|\bapple\b|\bgoogle\b|\bmicrosoft\b/.test(p);
  const topic = extractLiveSearchTopic(prompt);

  const tasks = [];
  if (wantHolidays) {
    tasks.push(fetchTodayObservances(temporal).then((data) => ({ type: 'holidays', data })));
  }
  if (wantNews || !wantHolidays) {
    tasks.push(fetchGoogleNewsHeadlines({ query: topic, regionCode: temporal.regionCode, limit: 6 }).then((data) => ({ type: 'gnews', data })));
    tasks.push(fetchWikimediaDailyFeed(temporal).then((data) => ({ type: 'wiki', data })));
  }
  if (wantTech || wantNews) {
    tasks.push(fetchHackerNewsTop({ query: wantTech ? topic || 'AI' : '', limit: 5 }).then((data) => ({ type: 'hn', data })));
  }

  const settled = await Promise.allSettled(tasks);
  const sections = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const { type, data } = res.value;

    if (type === 'holidays' && data) {
      if (data.holidays?.length) {
        sections.push(`Today's Observances & Holidays (${temporal.dateStr}):\n${data.holidays.map((h) => `- ${h}`).join('\n')}`);
      }
      if (data.events?.length) {
        sections.push(`On This Day in History:\n${data.events.map((e) => `- ${e}`).join('\n')}`);
      }
    }

    if (type === 'gnews' && Array.isArray(data) && data.length) {
      sections.push(`Latest Live Headlines (${temporal.regionLabel}):\n${data.map((i) => `- ${i.title}${i.pubDate ? ` (${i.pubDate.slice(0, 16)})` : ''}`).join('\n')}`);
    }

    if (type === 'wiki' && data?.news?.length) {
      sections.push(`Global Breaking News (Wikimedia):\n${data.news.slice(0, 4).map((i) => `- ${i.title}`).join('\n')}`);
    }

    if (type === 'hn' && Array.isArray(data) && data.length) {
      sections.push(`Trending Tech & AI (Hacker News):\n${data.map((i) => `- ${i.title}`).join('\n')}`);
    }
  }

  if (!sections.length) return '';

  return `\n\n[LIVE REAL-TIME CONTEXT — fetched ${temporal.dateStr} at ${temporal.timeStr} ${temporal.timeZone}]:\n${sections.join('\n\n')}\nUse ONLY verified facts from the live context above and your reliable knowledge. Cite exact current year (${temporal.year}) and date (${temporal.dateStr}). Do NOT invent fake dates, prices, or personal events.`;
}

/**
 * Fetches unified real-time trends feed for the TrendsView UI (zero hardcoded stale 2026 data).
 */
export async function fetchLiveTrendsFeed() {
  const temporal = getTemporalContext();
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const [gnewsRes, hnRes, wikiRes, holRes] = await Promise.allSettled([
    fetchGoogleNewsHeadlines({ query: '', regionCode: temporal.regionCode, limit: 6 }),
    fetchHackerNewsTop({ query: '', limit: 6 }),
    fetchWikimediaDailyFeed(temporal),
    fetchTodayObservances(temporal)
  ]);

  const items = [];

  if (holRes.status === 'fulfilled' && holRes.value?.holidays?.length) {
    items.push({
      id: `today_special_${temporal.isoDate}`,
      title: `Today: ${temporal.dateStr}`,
      description: holRes.value.holidays.slice(0, 4).join(' • '),
      category: 'TODAY & HISTORY',
      source: 'Wikimedia Holidays',
      updatedAt: stamp,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(temporal.dateStr.split(',')[1]?.trim().replace(' ', '_') || 'Main_Page')}`
    });
  }

  if (gnewsRes.status === 'fulfilled' && Array.isArray(gnewsRes.value)) {
    gnewsRes.value.forEach((n) => {
      items.push({ ...n, category: 'WORLD NEWS', updatedAt: n.pubDate ? new Date(n.pubDate).toLocaleDateString([], { month: 'short', day: 'numeric' }) : stamp });
    });
  }

  if (hnRes.status === 'fulfilled' && Array.isArray(hnRes.value)) {
    hnRes.value.forEach((n) => {
      items.push({ ...n, category: 'AI & TECH', updatedAt: stamp });
    });
  }

  if (wikiRes.status === 'fulfilled' && wikiRes.value) {
    (wikiRes.value.news || []).slice(0, 3).forEach((n) => items.push({ ...n, updatedAt: stamp }));
    if (wikiRes.value.featuredArticle) items.push({ ...wikiRes.value.featuredArticle, updatedAt: stamp });
    (wikiRes.value.onThisDay || []).slice(0, 2).forEach((n) => items.push({ ...n, updatedAt: stamp }));
  }

  return {
    items,
    temporal,
    lastUpdated: new Date().toISOString()
  };
}
