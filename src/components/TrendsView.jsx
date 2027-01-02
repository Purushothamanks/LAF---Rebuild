import React, { useState, useEffect } from 'react';
import { RefreshCw, ExternalLink } from 'lucide-react';
import { apiUrl } from '../api';
import { fetchLiveTrendsFeed, getTemporalContext } from '../utils/liveGrounding';

const CATEGORIES = ['ALL', 'WORLD NEWS', 'INDIA / NATIONAL', 'AI & TECH', 'BUSINESS', 'SCIENCE', 'SPORTS', 'HEALTH', 'ENTERTAINMENT', 'TODAY & HISTORY'];

export default function TrendsView() {
  const [trends, setTrends] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [lastUpdated, setLastUpdated] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const temporal = getTemporalContext();

  const fetchTrends = async (force = false) => {
    setLoading(true);
    setErrorMsg('');

    try {
      // 1. Try attached backend API first if running
      const res = await fetch(apiUrl(`/api/trends${force ? '?refresh=true' : ''}`));
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        if (data.success && Array.isArray(data.trends) && data.trends.length > 0) {
          setTrends(data.trends);
          setLastUpdated(new Date(data.lastUpdated || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          setLoading(false);
          return;
        }
      }
    } catch {}

    // 2. Live browser-direct real-time feeds (Google News, Hacker News, Wikimedia Holidays & News)
    try {
      const live = await fetchLiveTrendsFeed();
      if (live.items && live.items.length > 0) {
        setTrends(live.items);
        setLastUpdated(new Date(live.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } else {
        setErrorMsg('Live feeds are temporarily unreachable. Tap Refresh to try again.');
      }
    } catch {
      setErrorMsg('Could not load live trends right now. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrends();
  }, []);

  const filtered = filterCategory === 'ALL'
    ? trends
    : trends.filter((t) => (t.category || '').toUpperCase().includes(filterCategory));

  return (
    <div style={{ flex: 1, minHeight: 0, width: '100%', maxWidth: '100%', padding: 'clamp(12px, 3vw, 24px)', overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box' }}>
      {/* Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
        <div>
          <h1 className="text-glow" style={{ fontSize: '1.65rem', fontWeight: '800', marginBottom: '4px' }}>
            Live Daily Trends & News
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem' }}>
            {temporal.dateStr} • {temporal.regionLabel} & Global
            {lastUpdated ? ` • Updated ${lastUpdated}` : ''}
          </p>
        </div>

        <button
          onClick={() => fetchTrends(true)}
          className="btn-cyber"
          disabled={loading}
          style={{ padding: '10px 16px', fontSize: '0.85rem' }}
        >
          <RefreshCw style={{ width: '16px', animation: loading ? 'spin 1s linear infinite' : 'none' }} />
          {loading ? 'Refreshing...' : 'Refresh Live'}
        </button>
      </div>

      {/* Category Filter Chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '20px' }}>
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setFilterCategory(cat)}
            style={{
              padding: '6px 14px',
              borderRadius: '20px',
              border: filterCategory === cat ? '1px solid #3b82f6' : '1px solid var(--border-color)',
              background: filterCategory === cat ? 'rgba(59, 130, 246, 0.2)' : 'rgba(255, 255, 255, 0.03)',
              color: filterCategory === cat ? '#60a5fa' : 'var(--text-muted)',
              fontSize: '0.76rem',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            {cat}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="glass-panel" style={{ padding: '16px', marginBottom: '16px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
          {errorMsg}
        </div>
      )}

      {/* Trend Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '16px' }}>
        {filtered.map((item) => (
          <div key={item.id} className="glass-panel" style={{ padding: '18px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px' }}>
                <span style={{
                  fontSize: '0.68rem',
                  fontWeight: '700',
                  padding: '3px 8px',
                  borderRadius: '12px',
                  background: 'rgba(59, 130, 246, 0.16)',
                  color: '#60a5fa',
                  border: '1px solid rgba(59, 130, 246, 0.35)'
                }}>
                  {item.category || 'LIVE'}
                </span>

                <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                  {item.updatedAt || ''}
                </span>
              </div>

              <h3 style={{ fontSize: '1rem', fontWeight: '700', color: 'var(--text-primary, #f8fafc)', marginBottom: '8px', lineHeight: '1.35' }}>
                {item.title}
              </h3>

              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', lineHeight: '1.5', marginBottom: '12px' }}>
                {item.description}
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '10px' }}>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                {item.source || 'Live Feed'}
              </span>

              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#60a5fa', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.78rem', textDecoration: 'none', fontWeight: '600' }}
                >
                  Read <ExternalLink style={{ width: '13px' }} />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

      {!loading && filtered.length === 0 && !errorMsg && (
        <div className="glass-panel" style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
          No live items in this category yet. Try &quot;ALL&quot; or tap Refresh Live.
        </div>
      )}
    </div>
  );
}
