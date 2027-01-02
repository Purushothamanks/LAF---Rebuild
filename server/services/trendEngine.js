const axios = require('axios');
const {
  RSS_FEEDS,
  stripHtml,
  fetchRssFeed,
  fetchOkSurfFeed,
  formatDateTag,
  dedupeItems
} = require('./webSearch');

const USER_AGENT = 'Mozilla/5.0 (compatible; LAF-AI-Platform/2.0; +https://lafsai.web.app)';

let cachedTrends = [];
let lastFetchedTime = 0;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // Auto-update every 5 minutes

async function fetchWikiSummary(topic) {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
    const res = await axios.get(url, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    });
    if (res.data && res.data.extract) {
      return {
        title: res.data.title,
        description: stripHtml(res.data.extract),
        url: res.data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(topic)}`,
        thumbnail: res.data.thumbnail?.source || null
      };
    }
  } catch {}
  return null;
}

/**
 * Fetch latest real-time national (India), international/world, tech, business,
 * science/space, sports, health, entertainment & today's observances.
 */
async function getLatestTrends(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && cachedTrends.length > 0 && (nowMs - lastFetchedTime < REFRESH_INTERVAL_MS)) {
    return cachedTrends;
  }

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
  const stamp = now.toLocaleTimeString([], { timeZone, hour: '2-digit', minute: '2-digit' });

  const feedList = [
    RSS_FEEDS.india_nation,
    RSS_FEEDS.the_hindu,
    RSS_FEEDS.world_in,
    RSS_FEEDS.bbc_world,
    RSS_FEEDS.tech,
    RSS_FEEDS.business,
    RSS_FEEDS.science,
    RSS_FEEDS.sports,
    RSS_FEEDS.health,
    RSS_FEEDS.entertainment
  ];

  const [holRes, wikiFeatRes, hnRes, spaceRes, oksurfRes, ...rssResults] = await Promise.allSettled([
    axios.get(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${month}/${day}`, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    }),
    axios.get(`https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${year}/${month}/${day}`, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 5000
    }),
    axios.get('https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=6', { timeout: 4500 }),
    axios.get('https://api.spaceflightnewsapi.net/v4/articles/?limit=4', { timeout: 4500 }),
    fetchOkSurfFeed(5000),
    ...feedList.map((f) => fetchRssFeed(f.url, { source: f.source, category: f.category, limit: 6 }))
  ]);

  const trends = [];

  // 1. Today's Holidays & Observances
  if (holRes.status === 'fulfilled') {
    const holidays = (holRes.value.data?.holidays || [])
      .map((h) => stripHtml(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
      .filter((t) => t && t.length > 3 && t.length < 140)
      .slice(0, 5);
    if (holidays.length) {
      trends.push({
        id: `today_${year}${month}${day}`,
        title: `Today: ${dateStr}`,
        description: holidays.join(' • '),
        category: 'TODAY & HISTORY',
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(dateStr.split(',')[1]?.trim().replace(' ', '_') || 'Main_Page')}`,
        updatedAt: stamp,
        source: 'Wikimedia Holidays',
        timestamp: nowMs
      });
    }
  }

  // 2. Direct XML RSS Feeds (National, World, BBC, The Hindu, Tech, Business, Science, Sports, Health, Entertainment)
  rssResults.forEach((res, fIdx) => {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
    res.value.forEach((item, idx) => {
      if (!item.title) return;
      trends.push({
        id: `rss_${fIdx}_${idx}_${nowMs}`,
        title: item.title,
        description: item.description || `Latest ${item.category.toLowerCase()} update from ${item.source}.`,
        category: item.category,
        url: item.url || '',
        updatedAt: formatDateTag(item.pubDate) || stamp,
        source: item.source,
        timestamp: item.timestamp || 0
      });
    });
  });

  // 3. Fallback ok.surf headlines (if any RSS feed returned empty)
  if (oksurfRes.status === 'fulfilled' && oksurfRes.value) {
    const map = {
      World: 'WORLD NEWS',
      Business: 'BUSINESS',
      Technology: 'AI & TECH',
      Science: 'SCIENCE',
      Sports: 'SPORTS',
      Health: 'HEALTH',
      Entertainment: 'ENTERTAINMENT'
    };
    Object.entries(map).forEach(([okCat, lafCat]) => {
      const existing = trends.filter((t) => t.category === lafCat).length;
      if (existing >= 4) return;
      const list = Array.isArray(oksurfRes.value[okCat]) ? oksurfRes.value[okCat] : [];
      list.slice(0, 5 - existing).forEach((item, idx) => {
        if (!item?.title) return;
        trends.push({
          id: `ok_${okCat}_${idx}_${nowMs}`,
          title: stripHtml(item.title),
          description: `Live ${okCat.toLowerCase()} report from ${item.source || 'Global News'}.`,
          category: lafCat,
          url: item.link || '',
          thumbnail: item.og || null,
          updatedAt: stamp,
          source: item.source || 'Global News',
          timestamp: nowMs - idx * 60000
        });
      });
    });
  }

  // 4. Hacker News live stories
  if (hnRes.status === 'fulfilled' && Array.isArray(hnRes.value.data?.hits)) {
    hnRes.value.data.hits.slice(0, 5).forEach((h) => {
      if (!h.title) return;
      trends.push({
        id: `hn_${h.objectID}`,
        title: stripHtml(h.title),
        description: `Live tech discussion (${h.points || 0} pts • ${h.num_comments || 0} comments).`,
        category: 'AI & TECH',
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
        updatedAt: formatDateTag(h.created_at) || stamp,
        source: 'Hacker News',
        timestamp: h.created_at ? Date.parse(h.created_at) : 0
      });
    });
  }

  // 5. Spaceflight News
  if (spaceRes.status === 'fulfilled' && Array.isArray(spaceRes.value.data?.results)) {
    spaceRes.value.data.results.forEach((a) => {
      if (!a.title) return;
      trends.push({
        id: `space_${a.id}`,
        title: stripHtml(a.title),
        description: stripHtml(a.summary || '').slice(0, 180),
        category: 'SCIENCE',
        url: a.url || '',
        thumbnail: a.image_url || null,
        updatedAt: formatDateTag(a.published_at) || stamp,
        source: a.news_site || 'Spaceflight News',
        timestamp: a.published_at ? Date.parse(a.published_at) : 0
      });
    });
  }

  // 6. Wikimedia Featured News & On This Day
  if (wikiFeatRes.status === 'fulfilled' && wikiFeatRes.value.data) {
    const feat = wikiFeatRes.value.data;
    (feat.news || []).slice(0, 3).forEach((n, idx) => {
      trends.push({
        id: `wikinews_${idx}_${year}${month}${day}`,
        title: stripHtml(n.story || '').slice(0, 150),
        description: stripHtml(n.links?.[0]?.extract || n.story || '').slice(0, 180),
        category: 'WORLD NEWS',
        url: n.links?.[0]?.content_urls?.desktop?.page || '',
        updatedAt: stamp,
        source: 'Wikimedia In The News',
        timestamp: nowMs - 3600000
      });
    });
    (feat.onthisday || []).slice(0, 2).forEach((e, idx) => {
      trends.push({
        id: `otd_${idx}_${year}${month}${day}`,
        title: `${e.year}: ${stripHtml(e.text || '').slice(0, 120)}`,
        description: stripHtml(e.pages?.[0]?.extract || e.text || '').slice(0, 180),
        category: 'TODAY & HISTORY',
        url: e.pages?.[0]?.content_urls?.desktop?.page || '',
        updatedAt: stamp,
        source: 'On This Day',
        timestamp: 0
      });
    });
  }

  const finalTrends = dedupeItems(trends);
  if (finalTrends.length > 0) {
    cachedTrends = finalTrends;
    lastFetchedTime = nowMs;
    return cachedTrends;
  }

  return cachedTrends;
}

module.exports = {
  getLatestTrends,
  fetchWikiSummary
};
