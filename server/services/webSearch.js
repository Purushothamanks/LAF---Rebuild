const axios = require('axios');

const USER_AGENT = 'Mozilla/5.0 (compatible; LAF-AI-Platform/2.0; +https://lafsai.web.app)';

const RSS_FEEDS = {
  india_top: { url: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en', category: 'INDIA / NATIONAL', source: 'Google News India' },
  india_nation: { url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=en-IN&gl=IN&ceid=IN:en', category: 'INDIA / NATIONAL', source: 'Google News Nation' },
  the_hindu: { url: 'https://www.thehindu.com/news/national/feeder/default.rss', category: 'INDIA / NATIONAL', source: 'The Hindu' },
  world_in: { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en', category: 'WORLD NEWS', source: 'Google News World' },
  world_us: { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en', category: 'WORLD NEWS', source: 'Google News Global' },
  bbc_world: { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'WORLD NEWS', source: 'BBC World' },
  tech: { url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en', category: 'AI & TECH', source: 'Google News Tech' },
  business: { url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-IN&gl=IN&ceid=IN:en', category: 'BUSINESS', source: 'Google News Business' },
  science: { url: 'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=en-IN&gl=IN&ceid=IN:en', category: 'SCIENCE', source: 'Google News Science' },
  sports: { url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-IN&gl=IN&ceid=IN:en', category: 'SPORTS', source: 'Google News Sports' },
  health: { url: 'https://news.google.com/rss/headlines/section/topic/HEALTH?hl=en-US&gl=US&ceid=US:en', category: 'HEALTH', source: 'Google News Health' },
  entertainment: { url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-IN&gl=IN&ceid=IN:en', category: 'ENTERTAINMENT', source: 'Google News Entertainment' }
};

const feedCache = new Map();
const FEED_TTL_MS = 5 * 60 * 1000; // 5 minutes cache for rapid multi-query grounding

function stripHtml(text = '') {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block = '', tagName = '') {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? stripHtml(m[1]) : '';
}

function parseRssXml(xml = '', defaultSource = 'News', defaultCategory = 'WORLD NEWS', limit = 15) {
  if (!xml || typeof xml !== 'string') return [];
  const items = [];
  const matches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  for (const block of matches) {
    if (items.length >= limit) break;
    const rawTitle = extractTag(block, 'title');
    if (!rawTitle) continue;
    const link = extractTag(block, 'link');
    const description = extractTag(block, 'description').slice(0, 220);
    const pubDate = extractTag(block, 'pubDate');
    const explicitSource = extractTag(block, 'source');

    let source = explicitSource || defaultSource;
    let title = rawTitle;
    if (!explicitSource && rawTitle.includes(' - ')) {
      const parts = rawTitle.split(' - ');
      const tail = parts[parts.length - 1].trim();
      if (tail.length >= 2 && tail.length <= 40) {
        source = tail;
        title = parts.slice(0, -1).join(' - ').trim();
      }
    }

    const parsedTs = pubDate ? Date.parse(pubDate) : NaN;
    items.push({
      title,
      description,
      url: link,
      source,
      category: defaultCategory,
      pubDate,
      timestamp: Number.isFinite(parsedTs) ? parsedTs : 0
    });
  }

  return items;
}

async function fetchRssFeed(url, { source = 'News', category = 'WORLD NEWS', limit = 15, timeout = 5500, cacheKey = '' } = {}) {
  const key = cacheKey || url;
  const cached = feedCache.get(key);
  if (cached && Date.now() - cached.at < FEED_TTL_MS) {
    return cached.data.slice(0, limit);
  }
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/rss+xml, application/xml, text/xml, */*'
      },
      timeout,
      responseType: 'text'
    });
    const parsed = parseRssXml(res.data, source, category, Math.max(limit, 25));
    if (parsed.length > 0) {
      feedCache.set(key, { at: Date.now(), data: parsed });
    }
    return parsed.slice(0, limit);
  } catch {
    return cached ? cached.data.slice(0, limit) : [];
  }
}

async function fetchOkSurfFeed(timeout = 5500) {
  const key = 'oksurf_feed';
  const cached = feedCache.get(key);
  if (cached && Date.now() - cached.at < FEED_TTL_MS) {
    return cached.data;
  }
  try {
    const res = await axios.get('https://ok.surf/api/v1/cors/news-feed', {
      headers: { 'User-Agent': USER_AGENT },
      timeout
    });
    if (res.data && typeof res.data === 'object') {
      feedCache.set(key, { at: Date.now(), data: res.data });
      return res.data;
    }
  } catch {}
  return cached ? cached.data : null;
}

function extractSearchTopic(prompt = '') {
  return String(prompt || '')
    .toLowerCase()
    .replace(/[?!.,'"()[\]{}]/g, ' ')
    .replace(/\b(hey|buddy|bro|dude|laf|please|tell|me|give|show|what|whats|is|are|was|were|the|about|today|todays|tonight|latest|recent|recently|news|updates|update|trending|trend|trends|happening|happened|current|currently|breaking|daily|info|information|some|any|all|every|everything|around|world|global|globally|international|internationally|national|nationally|right|now|this|morning|evening|week|month|for|on|in|of|to|and|or|can|you|do|know|explain|check|find|get)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function scoreItemRelevance(item, keywords = []) {
  if (!keywords.length) return item.timestamp || 0;
  const hay = `${item.title || ''} ${item.description || ''} ${item.source || ''}`.toLowerCase();
  let hits = 0;
  for (const kw of keywords) {
    if (kw.length >= 2 && hay.includes(kw)) hits += kw.length >= 5 ? 3 : 2;
  }
  return hits * 1e12 + (item.timestamp || 0);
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

function formatDateTag(pubDate = '') {
  if (!pubDate) return '';
  const ts = Date.parse(pubDate);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin >= 0 && diffMin < 60) return `${diffMin}m ago`;
  if (diffMin >= 60 && diffMin < 1440) return `${Math.round(diffMin / 60)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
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
  return map[code] || `Weather code ${code}`;
}

async function fetchLiveWeather(query = '') {
  const m = String(query || '').match(/\b(?:weather|temperature|temp|rain|forecast|climate)\s+(?:in|at|for|of)\s+([a-zA-Z][a-zA-Z\s.-]{1,30})/i)
    || String(query || '').match(/\b([a-zA-Z][a-zA-Z\s.-]{1,25})\s+(?:weather|temperature|forecast)\b/i);
  const city = (m ? m[1] : '').replace(/\b(today|now|right now|live|current|tomorrow|please|tell|me)\b/gi, '').trim();
  if (!city || city.length < 2) return null;

  // Primary: wttr.in single-hop JSON (fast, zero geocoding needed)
  try {
    const wRes = await axios.get(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5500
    });
    const cur = wRes.data?.current_condition?.[0];
    if (cur) {
      const area = wRes.data?.nearest_area?.[0];
      const label = [area?.areaName?.[0]?.value || city, area?.country?.[0]?.value].filter(Boolean).join(', ');
      const today = wRes.data?.weather?.[0];
      const highLow = today ? ` | Today: ${today.mintempC}°C–${today.maxtempC}°C` : '';
      const desc = cur.weatherDesc?.[0]?.value || 'Clear';
      return `• **Live Weather (${label})**: ${cur.temp_C}°C (feels like ${cur.FeelsLikeC}°C), ${desc}, humidity ${cur.humidity}%, wind ${cur.windspeedKmph} km/h${highLow}`;
    }
  } catch {}

  // Fallback: Nominatim + Open-Meteo
  try {
    const geoRes = await axios.get(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`,
      { headers: { 'User-Agent': USER_AGENT }, timeout: 6500 }
    );
    const place = geoRes.data?.[0];
    if (!place?.lat || !place?.lon) return null;

    const wRes = await axios.get(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`,
      { timeout: 8000 }
    );
    const cur = wRes.data?.current;
    if (!cur) return null;
    const daily = wRes.data?.daily;
    const label = (place.display_name || city).split(',').slice(0, 3).map((s) => s.trim()).join(', ');
    const highLow = daily?.temperature_2m_max?.[0] != null
      ? ` | Today: ${daily.temperature_2m_min?.[0]}°C–${daily.temperature_2m_max?.[0]}°C, rain chance ${daily.precipitation_probability_max?.[0] ?? 0}%`
      : '';
    return `• **Live Weather (${label})**: ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature}°C), ${weatherCodeToText(cur.weather_code)}, humidity ${cur.relative_humidity_2m}%, wind ${cur.wind_speed_10m} km/h${highLow}`;
  } catch {
    return null;
  }
}

async function fetchLiveForex() {
  const key = 'fx_usd';
  const cached = feedCache.get(key);
  if (cached && Date.now() - cached.at < 30 * 60 * 1000) return cached.data;
  try {
    const res = await axios.get('https://open.er-api.com/v6/latest/USD', { timeout: 4000 });
    const r = res.data?.rates;
    if (!r) return null;
    const line = `• **Live Forex (USD Base)**: 1 USD = ₹${Number(r.INR).toFixed(2)} INR | €${Number(r.EUR).toFixed(3)} EUR | £${Number(r.GBP).toFixed(3)} GBP | ¥${Number(r.JPY).toFixed(2)} JPY | AED ${Number(r.AED).toFixed(2)}`;
    feedCache.set(key, { at: Date.now(), data: line });
    return line;
  } catch {
    return null;
  }
}

async function fetchLiveCrypto() {
  const key = 'crypto_prices';
  const cached = feedCache.get(key);
  if (cached && Date.now() - cached.at < 3 * 60 * 1000) return cached.data;
  try {
    const res = await axios.get(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd,inr&include_24hr_change=true',
      { timeout: 4500 }
    );
    const d = res.data;
    if (!d?.bitcoin) return null;
    const fmt = (obj, sym) => `${sym}: $${Number(obj.usd).toLocaleString()} (₹${Number(obj.inr).toLocaleString('en-IN')}, ${obj.usd_24h_change >= 0 ? '+' : ''}${Number(obj.usd_24h_change || 0).toFixed(2)}%)`;
    const line = `• **Live Crypto**: ${fmt(d.bitcoin, 'BTC')} | ${fmt(d.ethereum, 'ETH')} | ${fmt(d.solana, 'SOL')}`;
    feedCache.set(key, { at: Date.now(), data: line });
    return line;
  } catch {
    return null;
  }
}

/**
 * Multi-Source Global Real-Time Web Grounding Service (Zero Broken Proxies)
 * Directly pulls National (India), World/International, Tech/AI, Business, Science/Space,
 * Sports, Health, Entertainment, Weather, Forex, Crypto, Wikimedia Holidays & Wikipedia.
 */
async function searchWebGrounding(query = '') {
  if (!query || query.trim().length < 2) return null;
  const cleanQuery = query.trim();
  const lower = cleanQuery.toLowerCase();

  const now = new Date();
  let timeZone = 'Asia/Kolkata';
  try {
    timeZone = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {}
  const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const getPart = (t) => dateParts.find((p) => p.type === t)?.value || '';
  const year = getPart('year') || String(now.getFullYear());
  const month = getPart('month') || String(now.getMonth() + 1).padStart(2, '0');
  const day = getPart('day') || String(now.getDate()).padStart(2, '0');
  const dateStr = now.toLocaleDateString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hour12: true });

  const topic = extractSearchTopic(cleanQuery);
  const keywords = topic.split(/\s+/).filter((w) => w.length >= 2);

  const wantHolidays = /\b(special|holiday|holidays|festival|festivals|observance|observances|on this day|celebrate|day is it)\b/i.test(lower);
  const wantWeather = /\b(weather|temperature|temp|rain|forecast|climate)\b/i.test(lower);
  const wantForex = /\b(dollar|rupee|usd|inr|eur|gbp|forex|exchange rate|currency|conversion)\b/i.test(lower);
  const wantCrypto = /\b(bitcoin|btc|ethereum|eth|solana|sol|crypto|cryptocurrency)\b/i.test(lower);
  const isUtilityOnly = (wantWeather || wantForex || wantCrypto) && !/\b(news|headline|headlines|global|world|national|international|happening|briefing)\b/i.test(lower);
  const wantIndia = /\b(india|indian|national|nationally|delhi|mumbai|chennai|bengaluru|tamil|kashmir|rbi|modi|parliament|bcci|isro|supreme court|bjp|congress)\b/i.test(lower);
  const wantTech = /\b(ai|tech|technology|google|gemini|openai|gpt|claude|apple|microsoft|meta|nvidia|chip|gpu|software|startup|android|iphone|cyber|hack)\b/i.test(lower);
  const wantBusiness = /\b(business|economy|market|stock|sensex|nifty|nasdaq|gdp|inflation|rbi|fed|bank|finance|gold|oil|price|airline|tariff|trade)\b/i.test(lower);
  const wantScience = /\b(science|space|nasa|isro|spacex|rocket|orbit|planet|meteor|eclipse|discovery|research|climate|quantum)\b/i.test(lower);
  const wantSports = /\b(sport|sports|cricket|ipl|football|soccer|fifa|nba|f1|tennis|match|score|who won|world cup|kohli|rohit|bcci)\b/i.test(lower);
  const wantHealth = /\b(health|virus|disease|vaccine|who|outbreak|measles|flu|covid|hospital|medicine|fda)\b/i.test(lower);
  const wantEnt = /\b(movie|film|cinema|bollywood|hollywood|music|album|netflix|actor|oscar|grammy|celebrity|entertainment)\b/i.test(lower);
  const wantBroadDaily = !isUtilityOnly && /\b(all|everything|global|globally|international|internationally|national|nationally|world|worldwide|daily|headline|headlines|breaking|happening|update|updates|news|latest|trending|trends|briefing)\b/i.test(lower);

  const sections = [];
  const tasks = [];
  const collectedArticles = [];

  // 1. Live structured utilities (Weather / Forex / Crypto)
  if (wantWeather) {
    tasks.push(fetchLiveWeather(cleanQuery).then((line) => { if (line) sections.push(line); }));
  }
  if (wantForex) {
    tasks.push(fetchLiveForex().then((line) => { if (line) sections.push(line); }));
  }
  if (wantCrypto) {
    tasks.push(fetchLiveCrypto().then((line) => { if (line) sections.push(line); }));
  }

  // 2. Direct Topic Google News Search RSS (skip for utility-only queries and broad briefings with no specific topic)
  if (!isUtilityOnly && topic.length >= 2) {
    const searchUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-IN&gl=IN&ceid=IN:en`;
    tasks.push(fetchRssFeed(searchUrl, { source: 'Google News Search', category: 'MATCHED NEWS', limit: 10, cacheKey: `gsearch_${topic}` })
      .then((items) => {
        if (items.length) collectedArticles.push(...items.slice(0, 6));
      }));
  }

  // 3. Direct National + World + Category XML Feeds (zero proxy, zero 429)
  const feedJobs = [];
  if (!isUtilityOnly) {
    if (wantBroadDaily || wantIndia || !topic) {
      feedJobs.push(RSS_FEEDS.india_nation, RSS_FEEDS.the_hindu, RSS_FEEDS.world_in, RSS_FEEDS.bbc_world);
    }
    if (wantBroadDaily) {
      feedJobs.push(RSS_FEEDS.india_top, RSS_FEEDS.world_us, RSS_FEEDS.tech, RSS_FEEDS.business, RSS_FEEDS.science, RSS_FEEDS.sports);
    } else {
      if (wantTech) feedJobs.push(RSS_FEEDS.tech);
      if (wantBusiness) feedJobs.push(RSS_FEEDS.business);
      if (wantScience) feedJobs.push(RSS_FEEDS.science);
      if (wantSports) feedJobs.push(RSS_FEEDS.sports);
      if (wantHealth) feedJobs.push(RSS_FEEDS.health);
      if (wantEnt) feedJobs.push(RSS_FEEDS.entertainment);
    }
  }

  // Ensure every feed is queried at most once
  const uniqueFeeds = [...new Set(feedJobs)];
  for (const feed of uniqueFeeds) {
    tasks.push(fetchRssFeed(feed.url, { source: feed.source, category: feed.category, limit: 10 })
      .then((items) => collectedArticles.push(...items)));
  }

  // 4. Tech / AI live stream from Hacker News Algolia
  if (wantTech || wantBroadDaily) {
    tasks.push((async () => {
      try {
        const hnUrl = wantTech && topic
          ? `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(topic)}&tags=story&hitsPerPage=6`
          : `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=6`;
        const res = await axios.get(hnUrl, { timeout: 4500 });
        (res.data?.hits || []).slice(0, 5).forEach((h) => {
          if (h.title) {
            collectedArticles.push({
              title: stripHtml(h.title),
              source: 'Hacker News',
              category: 'AI & TECH',
              url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
              pubDate: h.created_at || '',
              timestamp: h.created_at ? Date.parse(h.created_at) : 0
            });
          }
        });
      } catch {}
    })());
  }

  // 5. Space / Science live API
  if (wantScience || wantBroadDaily) {
    tasks.push((async () => {
      try {
        const res = await axios.get('https://api.spaceflightnewsapi.net/v4/articles/?limit=4', { timeout: 4500 });
        (res.data?.results || []).forEach((a) => {
          if (a.title) {
            collectedArticles.push({
              title: stripHtml(a.title),
              source: a.news_site || 'Spaceflight News',
              category: 'SCIENCE',
              url: a.url || '',
              pubDate: a.published_at || '',
              timestamp: a.published_at ? Date.parse(a.published_at) : 0
            });
          }
        });
      } catch {}
    })());
  }

  // 6. Wikimedia Holidays + OnThisDay + Featured World News
  if (wantHolidays || wantBroadDaily) {
    tasks.push((async () => {
      try {
        const res = await axios.get(
          `https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${month}/${day}`,
          { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 }
        );
        const holidays = (res.data?.holidays || [])
          .map((h) => stripHtml(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
          .filter((t) => t && t.length > 3 && t.length < 140)
          .slice(0, 6);
        if (holidays.length) {
          sections.push(`• **Today's Observances (${dateStr})**: ${holidays.join(' | ')}`);
        }
      } catch {}
    })());

    tasks.push((async () => {
      try {
        const res = await axios.get(
          `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${year}/${month}/${day}`,
          { headers: { 'User-Agent': USER_AGENT }, timeout: 5000 }
        );
        (res.data?.news || []).slice(0, 4).forEach((n) => {
          const story = stripHtml(n.story || '').slice(0, 160);
          if (story) {
            collectedArticles.push({
              title: story,
              source: 'Wikimedia In The News',
              category: 'WORLD NEWS',
              url: n.links?.[0]?.content_urls?.desktop?.page || '',
              pubDate: now.toUTCString(),
              timestamp: Date.now() - 3600000
            });
          }
        });
      } catch {}
    })());
  }

  // 7. Wikipedia Search (factual entity/topic grounding — skip on generic daily briefings)
  if (topic.length >= 3 && !isUtilityOnly && !(wantBroadDaily && keywords.length <= 2)) {
    tasks.push((async () => {
      try {
        const sRes = await axios.get(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=2&format=json`,
          { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 }
        );
        const firstTitle = sRes.data?.query?.search?.[0]?.title;
        if (firstTitle) {
          const wRes = await axios.get(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(firstTitle)}`,
            { headers: { 'User-Agent': USER_AGENT }, timeout: 4000 }
          );
          if (wRes.data?.extract) {
            sections.push(`• **Reference (${wRes.data.title})**: ${wRes.data.extract.slice(0, 260)}`);
          }
        }
      } catch {}
    })());
  }

  await Promise.allSettled(tasks);

  const unique = dedupeItems(collectedArticles);
  if (unique.length > 0) {
    if (wantBroadDaily && keywords.length <= 2) {
      // Balanced multi-category global + national snapshot (like Gemini Daily Briefing!)
      const catOrder = ['INDIA / NATIONAL', 'WORLD NEWS', 'BUSINESS', 'AI & TECH', 'SCIENCE', 'SPORTS', 'HEALTH', 'ENTERTAINMENT', 'MATCHED NEWS'];
      for (const cat of catOrder) {
        const catItems = unique
          .filter((it) => it.category === cat)
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
          .slice(0, cat === 'INDIA / NATIONAL' || cat === 'WORLD NEWS' ? 4 : 2);
        if (catItems.length) {
          const lines = catItems.map((it) => {
            const age = formatDateTag(it.pubDate);
            return `  - ${it.title} (${it.source}${age ? `, ${age}` : ''})`;
          });
          sections.push(`**${cat}**:\n${lines.join('\n')}`);
        }
      }
    } else {
      // Relevance + recency ranked list for targeted questions
      const ranked = unique
        .sort((a, b) => scoreItemRelevance(b, keywords) - scoreItemRelevance(a, keywords))
        .slice(0, 10);
      const lines = ranked.map((it) => {
        const age = formatDateTag(it.pubDate);
        return `• ${it.title} — *${it.source}${age ? `, ${age}` : ''}*${it.url ? ` ([link](${it.url}))` : ''}`;
      });
      sections.push(`**Latest Verified Headlines (${dateStr}, ${timeStr} ${timeZone})**:\n${lines.join('\n')}`);
    }
  }

  if (sections.length > 0) {
    const combined = sections.join('\n\n');
    console.log(`[WEB-SEARCH] Grounded "${cleanQuery}" with ${unique.length} live articles across ${sections.length} sections`);
    return combined;
  }

  return null;
}

module.exports = {
  RSS_FEEDS,
  stripHtml,
  parseRssXml,
  fetchRssFeed,
  fetchOkSurfFeed,
  formatDateTag,
  dedupeItems,
  searchWebGrounding
};
