/**
 * LAF 24/7 Zero-Cost Global & National Daily Feed Generator
 * Runs on GitHub Actions every 30 minutes (free on public repos) and outputs
 * a compact, verified JSON snapshot served over raw.githubusercontent.com (CORS *).
 *
 * Output path: first CLI arg or ./live_daily_feed.json
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getLatestTrends } = require('../server/services/trendEngine');
const { stripHtml } = require('../server/services/webSearch');

const USER_AGENT = 'Mozilla/5.0 (compatible; LAF-AI-Platform/2.0; +https://lafsai.web.app)';

async function fetchHolidays(month, day) {
  try {
    const res = await axios.get(
      `https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/holidays/${month}/${day}`,
      { headers: { 'User-Agent': USER_AGENT }, timeout: 6000 }
    );
    return (res.data?.holidays || [])
      .map((h) => stripHtml(h.text).replace(/\s*\([^)]{60,}\)/g, ''))
      .filter((t) => t && t.length > 3 && t.length < 140)
      .slice(0, 8);
  } catch {
    return [];
  }
}

async function fetchForex() {
  try {
    const res = await axios.get('https://open.er-api.com/v6/latest/USD', { timeout: 5000 });
    const r = res.data?.rates;
    if (!r) return null;
    return {
      base: 'USD',
      updatedAt: res.data?.time_last_update_utc || new Date().toUTCString(),
      rates: {
        INR: Number(Number(r.INR).toFixed(2)),
        EUR: Number(Number(r.EUR).toFixed(4)),
        GBP: Number(Number(r.GBP).toFixed(4)),
        JPY: Number(Number(r.JPY).toFixed(2)),
        AED: Number(Number(r.AED).toFixed(2))
      }
    };
  } catch {
    return null;
  }
}

async function fetchCrypto() {
  try {
    const res = await axios.get(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd,inr&include_24hr_change=true',
      { timeout: 5500 }
    );
    const d = res.data;
    if (!d?.bitcoin) return null;
    return {
      BTC: { usd: d.bitcoin.usd, inr: d.bitcoin.inr, change24h: Number((d.bitcoin.usd_24h_change || 0).toFixed(2)) },
      ETH: { usd: d.ethereum?.usd, inr: d.ethereum?.inr, change24h: Number((d.ethereum?.usd_24h_change || 0).toFixed(2)) },
      SOL: { usd: d.solana?.usd, inr: d.solana?.inr, change24h: Number((d.solana?.usd_24h_change || 0).toFixed(2)) }
    };
  } catch {
    return null;
  }
}

async function main() {
  const outPath = path.resolve(process.argv[2] || path.join(process.cwd(), 'live_daily_feed.json'));
  const now = new Date();
  const timeZone = 'Asia/Kolkata';

  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const getPart = (t) => parts.find((p) => p.type === t)?.value || '';
  const year = getPart('year') || String(now.getUTCFullYear());
  const month = getPart('month') || String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = getPart('day') || String(now.getUTCDate()).padStart(2, '0');
  const dateStr = now.toLocaleDateString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  const [trendsRes, holidaysRes, forexRes, cryptoRes] = await Promise.allSettled([
    getLatestTrends(true),
    fetchHolidays(month, day),
    fetchForex(),
    fetchCrypto()
  ]);

  const items = trendsRes.status === 'fulfilled' && Array.isArray(trendsRes.value)
    ? trendsRes.value.slice(0, 120)
    : [];

  const categoryCounts = {};
  for (const it of items) {
    const c = it.category || 'WORLD NEWS';
    categoryCounts[c] = (categoryCounts[c] || 0) + 1;
  }

  const payload = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    dateStr,
    isoDate: `${year}-${month}-${day}`,
    timeZone,
    totalItems: items.length,
    categoryCounts,
    holidays: holidaysRes.status === 'fulfilled' ? holidaysRes.value : [],
    forex: forexRes.status === 'fulfilled' ? forexRes.value : null,
    crypto: cryptoRes.status === 'fulfilled' ? cryptoRes.value : null,
    items
  };

  if (items.length === 0) {
    console.error('[LIVE-FEED] Aborting write: 0 news items retrieved.');
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  console.log(`[LIVE-FEED] Wrote ${items.length} verified live items -> ${outPath}`);
  console.log('[LIVE-FEED] Categories:', JSON.stringify(categoryCounts));
}

main().catch((err) => {
  console.error('[LIVE-FEED] Fatal error:', err.message);
  process.exit(1);
});
