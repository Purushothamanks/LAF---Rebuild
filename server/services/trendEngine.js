const axios = require('axios');

let cachedTrends = [];
let lastFetchedTime = 0;
const REFRESH_INTERVAL_MS = 10 * 60 * 1000; // Auto-update every 10 minutes

function cleanExtractedText(rawHtmlOrText = '') {
  if (!rawHtmlOrText || typeof rawHtmlOrText !== 'string') return '';
  return rawHtmlOrText
    .replace(/<script\b[^<]*>([\s\S]*?)<\/script>/gi, '')
    .replace(/<style\b[^<]*>([\s\S]*?)<\/style>/gi, '')
    .replace(/<nav\b[^<]*>([\s\S]*?)<\/nav>/gi, '')
    .replace(/<footer\b[^<]*>([\s\S]*?)<\/footer>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWikiSummary(topic) {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
    const res = await axios.get(url, {
      headers: { 'User-Agent': 'LAF-AI-Platform/1.4 (contact@laf.ai)' },
      timeout: 5000
    });
    if (res.data && res.data.extract) {
      return {
        title: res.data.title,
        description: cleanExtractedText(res.data.extract),
        url: res.data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(topic)}`,
        thumbnail: res.data.thumbnail?.source || null
      };
    }
  } catch {}
  return null;
}

/**
 * Fetch latest real-time worldwide breaking news, today's observances, Wikimedia featured news, & tech trends
 */
async function getLatestTrends(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && cachedTrends.length > 0 && (nowMs - lastFetchedTime < REFRESH_INTERVAL_MS)) {
    return cachedTrends;
  }

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const stamp = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const trends = [];

  const [holRes, gnewsRes, hnRes, wikiFeatRes] = await Promise.allSettled([
    axios.get(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${month}/${day}`, {
      headers: { 'User-Agent': 'LAF-AI-Platform/1.4' },
      timeout: 4500
    }),
    axios.get(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent('https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en')}`, {
      timeout: 4500
    }),
    axios.get('https://hacker-news.firebaseio.com/v0/topstories.json', { timeout: 4000 }),
    axios.get(`https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${year}/${month}/${day}`, {
      headers: { 'User-Agent': 'LAF-AI-Platform/1.4' },
      timeout: 4500
    })
  ]);

  // 1. Today's Holidays & Observances
  if (holRes.status === 'fulfilled') {
    const holidays = (holRes.value.data?.holidays || [])
      .map((h) => cleanExtractedText(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
      .filter((t) => t && t.length > 3 && t.length < 140)
      .slice(0, 4);
    if (holidays.length) {
      trends.push({
        id: `today_${year}${month}${day}`,
        title: `Today: ${dateStr}`,
        description: holidays.join(' • '),
        category: 'TODAY & HISTORY',
        url: `https://en.wikipedia.org/wiki/${month}_${day}`,
        updatedAt: stamp,
        source: 'Wikimedia Holidays'
      });
    }
  }

  // 2. Live Google News Headlines (India & World)
  if (gnewsRes.status === 'fulfilled' && Array.isArray(gnewsRes.value.data?.items)) {
    gnewsRes.value.data.items.slice(0, 6).forEach((item, idx) => {
      if (!item.title) return;
      trends.push({
        id: `gnews_${idx}_${nowMs}`,
        title: cleanExtractedText(item.title),
        description: cleanExtractedText(item.description || '').slice(0, 180) || 'Breaking headline from Google News.',
        category: 'WORLD NEWS',
        url: item.link || '',
        updatedAt: item.pubDate ? new Date(item.pubDate).toLocaleDateString([], { month: 'short', day: 'numeric' }) : stamp,
        source: item.author || 'Google News'
      });
    });
  }

  // 3. Live HackerNews Top Stories (Tech & AI)
  if (hnRes.status === 'fulfilled' && Array.isArray(hnRes.value.data)) {
    const storyIds = hnRes.value.data.slice(0, 6);
    const storyResults = await Promise.allSettled(
      storyIds.map((id) => axios.get(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { timeout: 3500 }))
    );
    storyResults.forEach((sRes) => {
      const s = sRes.status === 'fulfilled' ? sRes.value.data : null;
      if (!s || !s.title) return;
      trends.push({
        id: `hn_${s.id}_${nowMs}`,
        title: cleanExtractedText(s.title),
        description: s.text ? cleanExtractedText(s.text).slice(0, 160) : `Live tech story with ${s.score || 0} points on Hacker News.`,
        category: 'AI & TECH',
        url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
        updatedAt: stamp,
        source: 'Hacker News'
      });
    });
  }

  // 4. Wikimedia Featured News & On This Day
  if (wikiFeatRes.status === 'fulfilled' && wikiFeatRes.value.data) {
    const feat = wikiFeatRes.value.data;
    (feat.news || []).slice(0, 3).forEach((n, idx) => {
      trends.push({
        id: `wikinews_${idx}_${nowMs}`,
        title: cleanExtractedText(n.story || '').slice(0, 140),
        description: cleanExtractedText(n.links?.[0]?.extract || n.story || '').slice(0, 180),
        category: 'WORLD NEWS',
        url: n.links?.[0]?.content_urls?.desktop?.page || '',
        updatedAt: stamp,
        source: 'Wikimedia News'
      });
    });
    if (feat.tfa) {
      trends.push({
        id: `wikitfa_${nowMs}`,
        title: `Featured Today: ${cleanExtractedText(feat.tfa.titles?.normalized || feat.tfa.title || '')}`,
        description: cleanExtractedText(feat.tfa.extract || '').slice(0, 190),
        category: 'SCIENCE',
        url: feat.tfa.content_urls?.desktop?.page || '',
        updatedAt: stamp,
        source: 'Wikipedia Today'
      });
    }
    (feat.onthisday || []).slice(0, 2).forEach((e, idx) => {
      trends.push({
        id: `otd_${idx}_${nowMs}`,
        title: `${e.year}: ${cleanExtractedText(e.text || '').slice(0, 110)}`,
        description: cleanExtractedText(e.pages?.[0]?.extract || e.text || '').slice(0, 180),
        category: 'TODAY & HISTORY',
        url: e.pages?.[0]?.content_urls?.desktop?.page || '',
        updatedAt: stamp,
        source: 'On This Day'
      });
    });
  }

  if (trends.length > 0) {
    cachedTrends = trends;
    lastFetchedTime = nowMs;
    return cachedTrends;
  }

  return cachedTrends;
}

module.exports = {
  getLatestTrends,
  fetchWikiSummary
};
