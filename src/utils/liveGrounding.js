/**
 * LAF Real-Time Global Live Grounding Engine v2.0 (Browser-Safe, Zero-Key, CORS-Verified)
 * Pulls live global & national headlines from ok.surf (380+ stories across 8 categories),
 * Wikimedia Featured News/Holidays, Hacker News Algolia, Spaceflight News v4,
 * Wikipedia Search API, Open-Meteo Weather, Open Exchange Rates, and CoinGecko Crypto.
 * Automatically replaces dead rss2json proxy calls.
 */

const NEWS_CACHE_TTL_MS = 5 * 60 * 1000;      // 5 minutes for breaking news
const HOLIDAY_CACHE_TTL_MS = 60 * 60 * 1000;  // 1 hour for daily holidays
const MARKET_CACHE_TTL_MS = 3 * 60 * 1000;    // 3 minutes for crypto/FX
const LIVE_FEED_CDN_URL = 'https://raw.githubusercontent.com/Purushothamanks/LAF---Rebuild/live-feed/live_daily_feed.json';

const memoryCache = new Map();

/**
 * Fetches the 24/7 zero-cost GitHub Actions snapshot (updated every 30 minutes).
 * Contains India National (The Hindu, Google News India/Nation), BBC World, Global World,
 * Tech/AI, Business, Science, Sports, Health, Entertainment, Holidays, Forex & Crypto.
 */
export async function fetchAutoDailyFeed() {
  const key = 'auto_daily_feed_cdn';
  const cached = getCached(key, NEWS_CACHE_TTL_MS);
  if (cached) return cached;

  // 5-minute cache-bust bucket so CDN stays fast yet always fresh
  const bucket = Math.floor(Date.now() / NEWS_CACHE_TTL_MS);
  const data = await fetchJsonWithTimeout(`${LIVE_FEED_CDN_URL}?t=${bucket}`, 5000);
  if (data && Array.isArray(data.items) && data.items.length > 0) {
    return setCached(key, data);
  }
  return null;
}

function getCached(key, ttlMs = NEWS_CACHE_TTL_MS) {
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

async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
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
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeItems(items = []) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const norm = String(it.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 55);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(it);
  }
  return out;
}

function formatAgeTag(isoOrDate = '') {
  if (!isoOrDate) return '';
  const ts = Date.parse(isoOrDate);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin >= 0 && diffMin < 60) return `${diffMin}m ago`;
  if (diffMin >= 60 && diffMin < 1440) return `${Math.round(diffMin / 60)}h ago`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
 * Returns true if the prompt asks for current/daily/national/international/global real-time info.
 */
export function needsLiveDailyContext(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  if (!p) return false;
  return /\b(today|today's|todays|tonight|yesterday|this morning|this evening|right now|nowadays|current|currently|latest|recent|recently|news|headline|headlines|breaking|trend|trends|trending|daily|update|updates|special|holiday|holidays|festival|festivals|observance|observances|event|events|happening|happened|on this day|this week|this month|this year|2026|2027|2028|global|globally|world|worldwide|international|national|india|indian|government|govt|ministry|parliament|supreme court|rbi|fed|war|strike|strikes|conflict|attack|avalanche|earthquake|cyclone|flood|disaster|crisis|summit|treaty|election|weather|temperature|temp|rain|forecast|climate|stock|stocks|sensex|nifty|nasdaq|market|price|gold|oil|petrol|dollar|rupee|usd|inr|eur|gbp|forex|exchange rate|currency|bitcoin|btc|ethereum|eth|solana|crypto|score|match|cricket|ipl|football|fifa|nba|f1|tennis|who won|release|released|launched|launch|ceo|president|prime minister|chief minister|cm of|pm of|isro|nasa|spacex|outbreak|vaccine|virus|movie|oscar|grammy|live|briefing)\b/i.test(p);
}

/**
 * Returns true only when the user EXPLICITLY requests a long/detailed/document-style answer.
 */
export function needsDetailedResponse(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  if (!p) return false;
  return /\b(in detail|detailed|explain thoroughly|deep dive|step by step|step-by-step|full guide|complete guide|comprehensive|elaborate|long answer|essay|report|document|specification|give me as doc|generate a doc|create a doc|canvas|blueprint|architecture|roadmap|full tutorial|everything about)\b/i.test(p);
}

export function isTodaySpecialQuery(prompt = '') {
  const p = String(prompt || '').toLowerCase().trim();
  return /\b(special today|today special|today's special|what'?s special|holiday today|holidays today|today'?s holiday|observance|on this day|happened today|festival today|day is it today|day today|celebrate today|celebrated today)\b/i.test(p);
}

function extractLiveSearchTopic(prompt = '') {
  const cleaned = String(prompt || '')
    .toLowerCase()
    .replace(/[?!.,'"()[\]{}]/g, ' ')
    .replace(/\b(hey|buddy|bro|dude|laf|please|tell|me|give|show|what|whats|is|are|was|were|the|about|today|todays|tonight|latest|recent|recently|news|updates|update|trending|trend|trends|in|on|of|for|to|and|or|right|now|current|currently|breaking|some|any|all|every|everything|can|you|headline|headlines|special|daily|info|information|global|globally|world|worldwide|international|internationally|national|nationally|happening|happened|briefing|morning|evening)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned.slice(0, 80) : '';
}

const OKSURF_CAT_MAP = {
  World: 'WORLD NEWS',
  US: 'WORLD NEWS',
  Business: 'BUSINESS',
  Technology: 'AI & TECH',
  Science: 'SCIENCE',
  Sports: 'SPORTS',
  Health: 'HEALTH',
  Entertainment: 'ENTERTAINMENT'
};

/**
 * Fetches ~380+ live global stories across 8 categories directly in browser (CORS-verified, zero proxy).
 */
export async function fetchOkSurfGlobalNews() {
  const key = 'oksurf_global_feed';
  const cached = getCached(key, NEWS_CACHE_TTL_MS);
  if (cached) return cached;

  const data = await fetchJsonWithTimeout('https://ok.surf/api/v1/cors/news-feed', 8500);
  if (!data || typeof data !== 'object') return [];

  const items = [];
  Object.entries(OKSURF_CAT_MAP).forEach(([rawCat, lafCat]) => {
    const list = Array.isArray(data[rawCat]) ? data[rawCat] : [];
    list.forEach((it, idx) => {
      const title = stripHtml(it?.title || '');
      if (!title) return;
      // Tag obvious India/National headlines for clear National grouping
      const isIndiaStory = /\b(india|indian|kashmir|delhi|mumbai|chennai|bengaluru|tamil nadu|kerala|rbi|bcci|isro|modi|parliament|rupee|sensex|nifty|kolkata|hyderabad|pune)\b/i.test(title);
      items.push({
        id: `ok_${rawCat}_${idx}`,
        title,
        description: `Live ${rawCat.toLowerCase()} report from ${it.source || 'Global News'}.`,
        url: it.link || '',
        thumbnail: it.og || null,
        source: it.source || 'Global News',
        category: isIndiaStory && (rawCat === 'World' || rawCat === 'Business' || rawCat === 'Sports') ? 'INDIA / NATIONAL' : lafCat,
        rank: idx
      });
    });
  });

  const unique = dedupeItems(items);
  if (unique.length) setCached(key, unique);
  return unique;
}

/**
 * Fetches today's real holidays, observances, and notable "On This Day" highlights from Wikimedia.
 */
export async function fetchTodayObservances(temporal = getTemporalContext()) {
  const key = `holidays_${temporal.isoDate}`;
  const cached = getCached(key, HOLIDAY_CACHE_TTL_MS);
  if (cached) return cached;

  const [holidaysData, selectedData] = await Promise.all([
    fetchJsonWithTimeout(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${temporal.month}/${temporal.day}`, 5000),
    fetchJsonWithTimeout(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/${temporal.month}/${temporal.day}`, 5000)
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
 * Fetches Wikimedia daily featured feed (world breaking news + featured article + on this day).
 */
export async function fetchWikimediaDailyFeed(temporal = getTemporalContext()) {
  const key = `wikifeed_${temporal.isoDate}`;
  const cached = getCached(key, NEWS_CACHE_TTL_MS * 2);
  if (cached) return cached;

  const data = await fetchJsonWithTimeout(
    `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${temporal.year}/${temporal.month}/${temporal.day}`,
    5500
  );
  if (!data) return null;

  const news = (data.news || []).slice(0, 6).map((n, idx) => ({
    id: `wikinews_${idx}_${temporal.isoDate}`,
    title: stripHtml(n.story || '').slice(0, 160),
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
    title: `${e.year}: ${stripHtml(e.text || '').slice(0, 120)}`,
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
 * Fetches live top/latest tech & AI stories from Hacker News Algolia (CORS-verified).
 */
export async function fetchHackerNewsTop({ query = '', limit = 6 } = {}) {
  const q = String(query || '').trim();
  const key = `hn_${q.toLowerCase()}_${limit}`;
  const cached = getCached(key);
  if (cached) return cached;

  const url = q
    ? `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=${limit}`
    : `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=${limit}`;

  const data = await fetchJsonWithTimeout(url, 4500);
  const items = (data?.hits || []).map((h) => ({
    id: `hn_${h.objectID}`,
    title: stripHtml(h.title || ''),
    description: `Live tech story (${h.points || 0} pts • ${h.num_comments || 0} comments).`,
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    source: 'Hacker News',
    category: 'AI & TECH',
    updatedAt: formatAgeTag(h.created_at)
  })).filter((i) => i.title);

  if (items.length) setCached(key, items);
  return items;
}

/**
 * Fetches live space & science articles from Spaceflight News API v4 (CORS *).
 */
export async function fetchSpaceScienceNews(limit = 4) {
  const key = `space_${limit}`;
  const cached = getCached(key, NEWS_CACHE_TTL_MS * 2);
  if (cached) return cached;

  const data = await fetchJsonWithTimeout(`https://api.spaceflightnewsapi.net/v4/articles/?limit=${limit}`, 4500);
  const items = (data?.results || []).map((a) => ({
    id: `space_${a.id}`,
    title: stripHtml(a.title || ''),
    description: stripHtml(a.summary || '').slice(0, 180),
    url: a.url || '',
    thumbnail: a.image_url || null,
    source: a.news_site || 'Spaceflight News',
    category: 'SCIENCE',
    updatedAt: formatAgeTag(a.published_at)
  })).filter((i) => i.title);

  if (items.length) setCached(key, items);
  return items;
}

/**
 * Fetches live factual summary via Wikipedia Search API (CORS origin=*).
 */
export async function fetchWikipediaTopicSummary(topic = '') {
  const q = String(topic || '').trim();
  if (q.length < 3) return '';
  const search = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json&origin=*`,
    4000
  );
  const title = search?.query?.search?.[0]?.title;
  if (!title) return '';
  const summary = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
    4000
  );
  if (!summary?.extract) return '';
  return `Reference (${summary.title}): ${stripHtml(summary.extract).slice(0, 280)}`;
}

function weatherCodeToText(code) {
  const map = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle',
    61: 'Light rain', 63: 'Moderate rain', 65: 'Heavy rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    80: 'Rain showers', 81: 'Moderate showers', 82: 'Violent showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Severe thunderstorm'
  };
  return map[code] || `Code ${code}`;
}

export async function fetchLiveWeatherLine(prompt = '') {
  const m = String(prompt || '').match(/\b(?:weather|temperature|temp|rain|forecast|climate)\s+(?:in|at|for|of)\s+([a-zA-Z][a-zA-Z\s.-]{1,30})/i)
    || String(prompt || '').match(/\b([a-zA-Z][a-zA-Z\s.-]{1,25})\s+(?:weather|temperature|forecast)\b/i);
  const city = (m ? m[1] : '').replace(/\b(today|now|right now|live|current|tomorrow|please|tell|me)\b/gi, '').trim();
  if (!city || city.length < 2) return '';

  // Primary: wttr.in single-hop JSON (CORS *, zero geocoding needed)
  const wttr = await fetchJsonWithTimeout(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, 7500);
  const wCur = wttr?.current_condition?.[0];
  if (wCur) {
    const area = wttr?.nearest_area?.[0];
    const label = [area?.areaName?.[0]?.value || city, area?.country?.[0]?.value].filter(Boolean).join(', ');
    const today = wttr?.weather?.[0];
    const range = today ? ` | Today: ${today.mintempC}°C–${today.maxtempC}°C` : '';
    return `Live Weather (${label}): ${wCur.temp_C}°C (feels like ${wCur.FeelsLikeC}°C), ${wCur.weatherDesc?.[0]?.value || 'Clear'}, humidity ${wCur.humidity}%, wind ${wCur.windspeedKmph} km/h${range}`;
  }

  // Fallback: Nominatim + Open-Meteo
  const geoList = await fetchJsonWithTimeout(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`, 6500);
  const place = Array.isArray(geoList) ? geoList[0] : null;
  if (!place?.lat || !place?.lon) return '';

  const w = await fetchJsonWithTimeout(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`,
    8000
  );
  const cur = w?.current;
  if (!cur) return '';
  const daily = w?.daily;
  const label = (place.display_name || city).split(',').slice(0, 3).map((s) => s.trim()).join(', ');
  const range = daily?.temperature_2m_max?.[0] != null
    ? ` | Today: ${daily.temperature_2m_min?.[0]}°C–${daily.temperature_2m_max?.[0]}°C, rain chance ${daily.precipitation_probability_max?.[0] ?? 0}%`
    : '';
  return `Live Weather (${label}): ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature}°C), ${weatherCodeToText(cur.weather_code)}, humidity ${cur.relative_humidity_2m}%, wind ${cur.wind_speed_10m} km/h${range}`;
}

export async function fetchLiveForexLine() {
  const key = 'fx_usd';
  const cached = getCached(key, 30 * 60 * 1000);
  if (cached) return cached;
  const data = await fetchJsonWithTimeout('https://open.er-api.com/v6/latest/USD', 4000);
  const r = data?.rates;
  if (!r) return '';
  const line = `Live Forex (USD Base): 1 USD = ₹${Number(r.INR).toFixed(2)} INR | €${Number(r.EUR).toFixed(3)} EUR | £${Number(r.GBP).toFixed(3)} GBP | ¥${Number(r.JPY).toFixed(2)} JPY | AED ${Number(r.AED).toFixed(2)}`;
  return setCached(key, line);
}

export async function fetchLiveCryptoLine() {
  const key = 'crypto_prices';
  const cached = getCached(key, MARKET_CACHE_TTL_MS);
  if (cached) return cached;
  const d = await fetchJsonWithTimeout(
    'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd,inr&include_24hr_change=true',
    4500
  );
  if (!d?.bitcoin) return '';
  const fmt = (obj, sym) => `${sym}: $${Number(obj.usd).toLocaleString()} (₹${Number(obj.inr).toLocaleString('en-IN')}, ${obj.usd_24h_change >= 0 ? '+' : ''}${Number(obj.usd_24h_change || 0).toFixed(2)}%)`;
  return setCached(key, `Live Crypto: ${fmt(d.bitcoin, 'BTC')} | ${fmt(d.ethereum, 'ETH')} | ${fmt(d.solana, 'SOL')}`);
}

/**
 * Builds a rich, real-time global + national grounding block to inject into LLM prompts.
 */
export async function buildLiveGroundingContext(prompt = '', temporal = getTemporalContext()) {
  if (!needsLiveDailyContext(prompt)) return '';

  const p = String(prompt || '').toLowerCase();
  const topic = extractLiveSearchTopic(prompt);
  const keywords = topic.split(/\s+/).filter((w) => w.length >= 2);

  const wantHolidays = isTodaySpecialQuery(prompt) || /\b(holiday|holidays|festival|festivals|special|observance)\b/.test(p);
  const wantWeather = /\b(weather|temperature|temp|rain|forecast|climate)\b/.test(p);
  const wantForex = /\b(dollar|rupee|usd|inr|eur|gbp|forex|exchange rate|currency|conversion)\b/.test(p);
  const wantCrypto = /\b(bitcoin|btc|ethereum|eth|solana|sol|crypto|cryptocurrency)\b/.test(p);
  const isUtilityOnly = (wantWeather || wantForex || wantCrypto) && !/\b(news|headline|headlines|global|world|national|international|happening|briefing)\b/.test(p);
  const wantTech = /\b(ai|tech|gemini|openai|gpt|claude|llm|coding|software|chip|gpu|startup|apple|google|microsoft|samsung|iphone|android)\b/.test(p);
  const wantScience = /\b(science|space|nasa|isro|spacex|rocket|orbit|meteor|eclipse|discovery|planet)\b/.test(p);
  const wantBroadDaily = !isUtilityOnly && /\b(all|everything|global|globally|international|internationally|national|nationally|world|worldwide|daily|headline|headlines|breaking|happening|update|updates|news|latest|trending|trends|briefing)\b/.test(p);

  const tasks = [];
  if (wantWeather) tasks.push(fetchLiveWeatherLine(prompt).then((d) => ({ type: 'line', d })));
  if (wantForex) tasks.push(fetchLiveForexLine().then((d) => ({ type: 'line', d })));
  if (wantCrypto) tasks.push(fetchLiveCryptoLine().then((d) => ({ type: 'line', d })));
  if (wantHolidays) tasks.push(fetchTodayObservances(temporal).then((d) => ({ type: 'holidays', d })));

  // Always check our 24/7 zero-cost GitHub Actions snapshot first (includes The Hindu, Google News India/World, BBC World!)
  if (!isUtilityOnly) {
    tasks.push(fetchAutoDailyFeed().then((d) => ({ type: 'auto', d })));
  }

  // Merge live browser-direct CORS feeds in parallel for maximum recency & coverage
  if (!isUtilityOnly && (wantBroadDaily || !wantHolidays)) {
    tasks.push(fetchOkSurfGlobalNews().then((d) => ({ type: 'oksurf', d })));
    tasks.push(fetchWikimediaDailyFeed(temporal).then((d) => ({ type: 'wiki', d })));
  }
  if (!isUtilityOnly && (wantTech || wantBroadDaily)) {
    tasks.push(fetchHackerNewsTop({ query: wantTech && keywords.length ? topic : '', limit: 6 }).then((d) => ({ type: 'hn', d })));
  }
  if (!isUtilityOnly && (wantScience || wantBroadDaily)) {
    tasks.push(fetchSpaceScienceNews(4).then((d) => ({ type: 'space', d })));
  }
  if (topic.length >= 3 && !isUtilityOnly && !(wantBroadDaily && keywords.length <= 2)) {
    tasks.push(fetchWikipediaTopicSummary(topic).then((d) => ({ type: 'line', d })));
  }

  const settled = await Promise.allSettled(tasks);
  const sections = [];
  const allNews = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const { type, d } = res.value;
    if (type === 'line' && d) sections.push(d);
    if (type === 'auto' && d) {
      if (Array.isArray(d.items)) allNews.push(...d.items);
      if (wantHolidays && d.holidays?.length) {
        sections.push(`Today's Observances & Holidays (${d.dateStr || temporal.dateStr}):\n${d.holidays.map((h) => `- ${h}`).join('\n')}`);
      }
      if (wantForex && d.forex?.rates) {
        const r = d.forex.rates;
        sections.push(`Forex Snapshot (USD Base): 1 USD = ₹${r.INR} INR | €${r.EUR} EUR | £${r.GBP} GBP | ¥${r.JPY} JPY | AED ${r.AED}`);
      }
      if (wantCrypto && d.crypto?.BTC) {
        sections.push(`Crypto Snapshot: BTC $${Number(d.crypto.BTC.usd).toLocaleString()} (₹${Number(d.crypto.BTC.inr).toLocaleString('en-IN')}) | ETH $${Number(d.crypto.ETH?.usd || 0).toLocaleString()}`);
      }
    }
    if (type === 'holidays' && d) {
      if (d.holidays?.length) sections.push(`Today's Observances & Holidays (${temporal.dateStr}):\n${d.holidays.map((h) => `- ${h}`).join('\n')}`);
      if (d.events?.length) sections.push(`On This Day in History:\n${d.events.map((e) => `- ${e}`).join('\n')}`);
    }
    if (type === 'oksurf' && Array.isArray(d)) allNews.push(...d);
    if (type === 'wiki' && d?.news?.length) allNews.push(...d.news);
    if (type === 'hn' && Array.isArray(d)) allNews.push(...d);
    if (type === 'space' && Array.isArray(d)) allNews.push(...d);
  }

  const uniqueNews = dedupeItems(allNews);
  if (uniqueNews.length) {
    if (wantBroadDaily && keywords.length <= 2) {
      // Multi-category Global + National Daily Briefing
      const catOrder = ['WORLD NEWS', 'INDIA / NATIONAL', 'BUSINESS', 'AI & TECH', 'SCIENCE', 'SPORTS', 'HEALTH', 'ENTERTAINMENT'];
      for (const cat of catOrder) {
        const picks = uniqueNews
          .filter((i) => i.category === cat)
          .slice(0, cat === 'WORLD NEWS' || cat === 'INDIA / NATIONAL' ? 4 : 2);
        if (picks.length) {
          sections.push(`${cat}:\n${picks.map((i) => `- ${i.title} (${i.source})`).join('\n')}`);
        }
      }
    } else {
      // Keyword-ranked match across all 380+ live global stories
      const scored = uniqueNews
        .map((it) => {
          const hay = `${it.title} ${it.description || ''} ${it.source || ''}`.toLowerCase();
          let score = 0;
          for (const kw of keywords) {
            if (hay.includes(kw)) score += kw.length >= 5 ? 3 : 2;
          }
          return { it, score };
        })
        .sort((a, b) => b.score - a.score || (a.it.rank ?? 99) - (b.it.rank ?? 99));

      const matched = scored.filter((x) => x.score > 0).slice(0, 8);
      const picks = (matched.length >= 2 ? matched : scored.slice(0, 8)).map((x) => x.it);
      sections.push(`Latest Global & National Headlines (${temporal.dateStr}):\n${picks.map((i) => `- ${i.title} (${i.source})`).join('\n')}`);
    }
  }

  if (!sections.length) return '';

  return `\n\n[LIVE REAL-TIME CONTEXT — fetched ${temporal.dateStr} at ${temporal.timeStr} ${temporal.timeZone}]:\n${sections.join('\n\n')}\nUse ONLY verified facts from the live context above and your reliable knowledge. Cite exact current year (${temporal.year}) and date (${temporal.dateStr}). Mention source names briefly when helpful. Do NOT invent fake numbers, dates, prices, or personal events.`;
}

/**
 * Fetches unified real-time national + international trends feed for the TrendsView UI.
 */
export async function fetchLiveTrendsFeed() {
  const temporal = getTemporalContext();
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // 1. Primary: 24/7 zero-cost GitHub Actions snapshot (full India National + BBC World + all 9 categories)
  const autoFeed = await fetchAutoDailyFeed();
  if (autoFeed && Array.isArray(autoFeed.items) && autoFeed.items.length >= 15) {
    return {
      items: dedupeItems(autoFeed.items),
      temporal,
      lastUpdated: autoFeed.generatedAt || new Date().toISOString()
    };
  }

  // 2. Fallback: live browser-direct CORS feeds
  const [okRes, hnRes, wikiRes, holRes, spaceRes] = await Promise.allSettled([
    fetchOkSurfGlobalNews(),
    fetchHackerNewsTop({ query: '', limit: 6 }),
    fetchWikimediaDailyFeed(temporal),
    fetchTodayObservances(temporal),
    fetchSpaceScienceNews(4)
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

  if (okRes.status === 'fulfilled' && Array.isArray(okRes.value)) {
    const perCatCount = {};
    const caps = {
      'WORLD NEWS': 8,
      'INDIA / NATIONAL': 6,
      'BUSINESS': 5,
      'AI & TECH': 5,
      'SCIENCE': 4,
      'SPORTS': 5,
      'HEALTH': 4,
      'ENTERTAINMENT': 4
    };
    okRes.value.forEach((n) => {
      const cat = n.category || 'WORLD NEWS';
      perCatCount[cat] = (perCatCount[cat] || 0);
      if (perCatCount[cat] >= (caps[cat] || 4)) return;
      perCatCount[cat]++;
      items.push({ ...n, updatedAt: stamp });
    });
  }

  if (hnRes.status === 'fulfilled' && Array.isArray(hnRes.value)) {
    hnRes.value.slice(0, 5).forEach((n) => items.push({ ...n, updatedAt: n.updatedAt || stamp }));
  }

  if (spaceRes.status === 'fulfilled' && Array.isArray(spaceRes.value)) {
    spaceRes.value.slice(0, 3).forEach((n) => items.push({ ...n, updatedAt: n.updatedAt || stamp }));
  }

  if (wikiRes.status === 'fulfilled' && wikiRes.value) {
    (wikiRes.value.news || []).slice(0, 3).forEach((n) => items.push({ ...n, updatedAt: stamp }));
    if (wikiRes.value.featuredArticle) items.push({ ...wikiRes.value.featuredArticle, updatedAt: stamp });
    (wikiRes.value.onThisDay || []).slice(0, 2).forEach((n) => items.push({ ...n, updatedAt: stamp }));
  }

  return {
    items: dedupeItems(items),
    temporal,
    lastUpdated: new Date().toISOString()
  };
}
