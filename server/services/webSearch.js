const axios = require('axios');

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
 * High-Performance Real-Time Web Search & Grounding Service
 * Pulls live Wikimedia Holidays/OnThisDay, Google News RSS, HackerNews, DuckDuckGo, and Wikipedia.
 */
async function searchWebGrounding(query = '') {
  if (!query || query.trim().length < 2) return null;
  const cleanQuery = query.trim();
  const lower = cleanQuery.toLowerCase();

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  const results = [];
  const tasks = [];

  // 1. Today's Holidays & Observances from Wikimedia (for "special today", "holiday", "on this day", etc.)
  if (/\b(today|special|holiday|festival|observance|on this day|happened|celebrate|day is it)\b/i.test(lower)) {
    tasks.push((async () => {
      try {
        const res = await axios.get(
          `https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${month}/${day}`,
          { headers: { 'User-Agent': 'LAF-AI-Platform/1.4' }, timeout: 4000 }
        );
        const holidays = (res.data?.holidays || [])
          .map((h) => stripHtml(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
          .filter((t) => t && t.length > 3 && t.length < 140)
          .slice(0, 6);
        if (holidays.length) {
          results.unshift(`• **Today's Observances (${dateStr})**: ${holidays.join(' | ')}`);
        }
      } catch {}
    })());

    tasks.push((async () => {
      try {
        const res = await axios.get(
          `https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/${month}/${day}`,
          { headers: { 'User-Agent': 'LAF-AI-Platform/1.4' }, timeout: 4000 }
        );
        const events = (res.data?.selected || [])
          .sort((a, b) => (b.year || 0) - (a.year || 0))
          .slice(0, 3)
          .map((e) => `${e.year}: ${stripHtml(e.text).slice(0, 120)}`);
        if (events.length) {
          results.push(`• **On This Day in History**: ${events.join(' | ')}`);
        }
      } catch {}
    })());
  }

  // 2. Google News RSS (Live Headlines)
  if (/\b(news|latest|breaking|trend|trends|trending|update|headline|happening|current|recent|today|who won|price|stock|score|election)\b/i.test(lower)) {
    tasks.push((async () => {
      try {
        const topic = lower
          .replace(/[?!.,'"]/g, ' ')
          .replace(/\b(hey|buddy|bro|laf|please|tell me|give me|what is|what are|whats|the|about|today|todays|latest|recent|news|updates|update|trending|trend|trends|in|on|of|for|me|right now|current|breaking|some|any|show|headline|headlines|special|daily|info)\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const rssUrl = topic.length >= 2
          ? `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-IN&gl=IN&ceid=IN:en`
          : `https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en`;
        const res = await axios.get(
          `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`,
          { timeout: 4500 }
        );
        const items = (res.data?.items || []).slice(0, 5);
        items.forEach((item) => {
          if (item.title) {
            results.push(`• **Live Headline**: ${stripHtml(item.title)}`);
          }
        });
      } catch {}
    })());

    // Wikimedia Featured News
    tasks.push((async () => {
      try {
        const res = await axios.get(
          `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${year}/${month}/${day}`,
          { headers: { 'User-Agent': 'LAF-AI-Platform/1.4' }, timeout: 4000 }
        );
        (res.data?.news || []).slice(0, 3).forEach((n) => {
          const story = stripHtml(n.story || '').slice(0, 140);
          if (story) results.push(`• **World News**: ${story}`);
        });
      } catch {}
    })());
  }

  // 3. DuckDuckGo HTML Search (Fallback / General Facts)
  tasks.push((async () => {
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
      const res = await axios.get(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        timeout: 4500
      });

      const html = res.data || '';
      const snippetMatches = html.match(/<a class="result__snippet[^>]*>([\s\S]*?)<\/a>/gi) || [];
      const titleMatches = html.match(/<a class="result__title[^>]*>([\s\S]*?)<\/a>/gi) || [];

      for (let i = 0; i < Math.min(snippetMatches.length, 3); i++) {
        const snippetText = stripHtml(snippetMatches[i]);
        const titleText = titleMatches[i] ? stripHtml(titleMatches[i]) : `Result ${i + 1}`;
        if (snippetText && snippetText.length > 15) {
          results.push(`• **${titleText}**: ${snippetText}`);
        }
      }
    } catch {}
  })());

  // 4. Wikipedia Summary REST API
  tasks.push((async () => {
    try {
      const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanQuery)}`;
      const wikiRes = await axios.get(wikiUrl, {
        headers: { 'User-Agent': 'LAF-AI-Platform/1.4 (https://github.com/Purushothamanks/LAF---Rebuild)' },
        timeout: 3500
      });
      if (wikiRes.data?.extract) {
        results.push(`• **Wikipedia (${wikiRes.data.title || cleanQuery})**: ${wikiRes.data.extract.slice(0, 260)}`);
      }
    } catch {}
  })());

  await Promise.allSettled(tasks);

  if (results.length > 0) {
    const combined = results.slice(0, 8).join('\n\n');
    console.log(`[WEB-SEARCH] Retrieved ${results.length} live grounded snippets for "${cleanQuery}"`);
    return combined;
  }

  return null;
}

module.exports = {
  searchWebGrounding
};
