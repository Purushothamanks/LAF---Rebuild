import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import UserMenu from './components/UserMenu';
import Navigation from './components/Navigation';
import ChatView from './components/ChatView';
import MediaStudio from './components/MediaStudio';
import TrendsView from './components/TrendsView';
import MemoryVault from './components/MemoryVault';
import SecurityVault from './components/SecurityVault';
import LoginModal from './components/LoginModal';
import MobileUpdateNotification from './components/MobileUpdateNotification';
import SettingsModal from './components/SettingsModal';
import DownloadAppModal from './components/DownloadAppModal';
import HelpFeedbackModal from './components/HelpFeedbackModal';
import { apiUrl } from './api';
import { getLocalUserDb, deleteLocalConversation, loadFullConversationFromVault } from './utils/aiClient';
import { getManualNuanceMode, setManualNuanceMode } from './utils/workflowTelemetry';
import { pullUserVaultFromSupabase, subscribeUserVaultRealtime } from './utils/supabaseSync';
import { requestAppFullscreen } from './utils/liveSync';

export default function App() {
  const storedUser = typeof window !== 'undefined' ? localStorage.getItem('laf_username') : null;
  const storedToken = typeof window !== 'undefined' ? localStorage.getItem('laf_token') : null;

  const [user, setUser] = useState(storedUser ? { username: storedUser } : null);
  const [token, setToken] = useState(storedToken || '');
  const [activeTab, setActiveTab] = useState('chat');
  const [customApiKey, setCustomApiKey] = useState(localStorage.getItem('laf_custom_api_key') || '');
  
  // Theme state ('dark' - Royal Blue Charcoal, or 'light')
  const [theme, setTheme] = useState(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('laf_theme') : 'dark';
    return saved === 'light' ? 'light' : 'dark';
  });

  // Modal toggle states
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDownloadAppOpen, setIsDownloadAppOpen] = useState(false);
  const [isHelpFeedbackOpen, setIsHelpFeedbackOpen] = useState(false);

  const [loadingSession, setLoadingSession] = useState(true);

  // Sidebar toggle state (open / closed)
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Conversation state
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);

  // 8-Pillar Autonomous Tools & Mode State (housed cleanly in UserMenu, zero chat clutter)
  const [synthesisMode, setSynthesisMode] = useState(false);
  const [redTeamMode, setRedTeamMode] = useState(false);
  const [nuanceMode, setNuanceMode] = useState(() => getManualNuanceMode());
  const [isLiveSymbiosisOpen, setIsLiveSymbiosisOpen] = useState(false);
  const [isAgencyOpen, setIsAgencyOpen] = useState(false);
  const [isProactiveOpen, setIsProactiveOpen] = useState(false);
  const [insightsCount, setInsightsCount] = useState(0);

  // Sync theme attribute to HTML root element and update meta theme-color whenever theme changes
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('laf_theme', theme);
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', theme === 'light' ? '#f8fafc' : '#090d16');
    }

    // Keep LAF native default to full screen across all environments
    if (typeof window !== 'undefined') {
      document.documentElement.classList.add('laf-app-fullscreen');
      if (document.body) {
        document.body.classList.add('laf-app-fullscreen');
      }

      const handleFirstInteraction = () => {
        requestAppFullscreen();
      };
      window.addEventListener('touchstart', handleFirstInteraction, { passive: true, once: true });
      window.addEventListener('click', handleFirstInteraction, { passive: true, once: true });
      window.addEventListener('pointerdown', handleFirstInteraction, { passive: true, once: true });

      // Immediate attempt if runtime allows
      requestAppFullscreen();

      return () => {
        window.removeEventListener('touchstart', handleFirstInteraction);
        window.removeEventListener('click', handleFirstInteraction);
        window.removeEventListener('pointerdown', handleFirstInteraction);
      };
    }
  }, [theme]);

  // Fresh Grand Launch Clean Migration: Wipes all historical sessions & databases for clean launch
  useEffect(() => {
    try {
      const FRESH_KEY = 'laf_grand_launch_diwali_2026_clean';
      if (typeof window !== 'undefined' && localStorage.getItem(FRESH_KEY) !== 'true') {
        localStorage.removeItem('laf_username');
        localStorage.removeItem('laf_token');
        localStorage.removeItem('laf_email');
        Object.keys(localStorage).forEach(k => {
          if (
            k.startsWith('laf_user_db_') ||
            k.startsWith('laf_db_') ||
            k.startsWith('laf_vault_') ||
            k.startsWith('laf_conversations') ||
            k.startsWith('laf_active_') ||
            k.startsWith('laf_messages_') ||
            k.startsWith('laf_profile_') ||
            k.startsWith('laf_directives_')
          ) {
            localStorage.removeItem(k);
          }
        });
        if (window.indexedDB) {
          try { window.indexedDB.deleteDatabase('LAF_Storage_Cluster'); } catch (e) {}
          try { window.indexedDB.deleteDatabase('LAF_AI_VAULT'); } catch (e) {}
        }
        localStorage.setItem(FRESH_KEY, 'true');
        setUser(null);
        setToken('');
        setConversations([]);
        setMessages([]);
        setActiveConvId(null);
      }
    } catch (e) {}
  }, []);

  // Validate session token on mount while maintaining permanent logged-in username
  useEffect(() => {
    const activeName = user?.username || storedUser;
    if (token) {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 3500);

      fetch(apiUrl('/api/auth/me'), {
        headers: { 'Authorization': `Bearer ${token}` },
        signal: controller.signal
      })
        .then(res => {
          clearTimeout(tid);
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            return res.json();
          }
          return null;
        })
        .then(data => {
          if (data && data.success && data.user) {
            setUser(data.user);
            fetchConversations(token, data.user.username);
          } else if (activeName) {
            setUser({ username: activeName });
            fetchConversations(token, activeName);
          }
        })
        .catch(err => {
          console.warn('Session check note:', err.message);
          if (activeName) {
            setUser({ username: activeName });
            fetchConversations(token, activeName);
          }
        })
        .finally(() => setLoadingSession(false));
    } else if (storedUser) {
      setUser({ username: storedUser });
      fetchConversations('', storedUser);
      setLoadingSession(false);
    } else {
      setLoadingSession(false);
    }
  }, [token]);

  // 24/7 Supabase Encrypted Cloud Sync: Pull on mount + Live Realtime Subscription across devices
  useEffect(() => {
    const activeName = user?.username;
    if (!activeName) return;

    let cancelled = false;
    pullUserVaultFromSupabase(activeName).then((res) => {
      if (!cancelled && res?.synced && !res.empty) {
        fetchConversations(token, activeName);
      }
    });

    const unsubscribe = subscribeUserVaultRealtime(activeName, () => {
      if (!cancelled) {
        fetchConversations(token, activeName);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [user?.username]);

  const fetchConversations = async (authToken, explicitUsername) => {
    const activeUsername = explicitUsername || user?.username || storedUser;
    if (!activeUsername) return;

    const t = authToken || token;
    let loaded = false;

    if (t) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(apiUrl('/api/chat/conversations'), {
          headers: { 'Authorization': `Bearer ${t}` },
          signal: controller.signal
        });
        clearTimeout(tid);
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (data.success && Array.isArray(data.conversations)) {
            setConversations(data.conversations);
            loaded = true;
          }
        }
      } catch (e) {
        console.warn('Backend conversations note:', e.message);
      }
    }

    if (!loaded) {
      // Fallback to local DB
      const db = getLocalUserDb(activeUsername);
      if (db && Array.isArray(db.conversations)) {
        setConversations(db.conversations.map(c => ({
          id: c.id,
          title: c.title,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          messageCount: c.messages ? c.messages.length : 0
        })));
      }
    }
  };

  const loadConversation = async (convId) => {
    const activeUsername = user?.username || storedUser;
    let loaded = false;

    if (token) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(apiUrl(`/api/chat/conversation/${convId}`), {
          headers: { 'Authorization': `Bearer ${token}` },
          signal: controller.signal
        });
        clearTimeout(tid);
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = await res.json();
          if (data.success && data.conversation) {
            setActiveConvId(data.conversation.id);
            setMessages(data.conversation.messages || []);
            loaded = true;
          }
        }
      } catch (e) {
        console.warn('Backend load conversation note:', e.message);
      }
    }

    if (!loaded && activeUsername) {
      try {
        const fullConv = await loadFullConversationFromVault(activeUsername, convId);
        if (fullConv && Array.isArray(fullConv.messages)) {
          setActiveConvId(fullConv.id);
          setMessages(fullConv.messages);
          loaded = true;
        }
      } catch (vaultErr) {}

      if (!loaded) {
        const db = getLocalUserDb(activeUsername);
        const found = db?.conversations?.find(c => c.id === convId);
        if (found) {
          setActiveConvId(found.id);
          setMessages(found.messages || []);
        }
      }
    }
  };

  const deleteConversation = async (convId) => {
    const activeUsername = user?.username || storedUser;
    if (token) {
      try {
        await fetch(apiUrl(`/api/chat/conversation/${convId}`), {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
      } catch (e) {}
    }

    if (activeUsername) {
      deleteLocalConversation(activeUsername, convId);
    }

    if (activeConvId === convId) {
      startNewChat();
    }
    fetchConversations(token, activeUsername);
  };

  const handleClearAllConversations = async () => {
    if (!window.confirm('Are you sure you want to delete all conversations? This cannot be undone.')) {
      return;
    }
    const activeUsername = user?.username || storedUser;
    if (token) {
      try {
        await fetch(apiUrl('/api/chat/conversations/all'), {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
      } catch (e) {}
    }

    // Wipe all conversation local databases & IndexedDB
    Object.keys(localStorage).forEach(k => {
      if (
        k.startsWith('laf_user_db_') ||
        k.startsWith('laf_db_') ||
        k.startsWith('laf_vault_') ||
        k.startsWith('laf_conversations') ||
        k.startsWith('laf_active_') ||
        k.startsWith('laf_messages_')
      ) {
        localStorage.removeItem(k);
      }
    });

    if (window.indexedDB) {
      try { window.indexedDB.deleteDatabase('LAF_Storage_Cluster'); } catch (e) {}
      try { window.indexedDB.deleteDatabase('LAF_AI_VAULT'); } catch (e) {}
    }

    setConversations([]);
    setMessages([]);
    setActiveConvId(null);
  };

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
  };

  const handleLogin = (userData, sessionToken) => {
    localStorage.setItem('laf_token', sessionToken);
    if (userData?.username) {
      localStorage.setItem('laf_username', userData.username);
    }
    setUser(userData);
    setToken(sessionToken);
    fetchConversations(sessionToken, userData?.username);
  };

  const handleLogout = () => {
    localStorage.removeItem('laf_token');
    localStorage.removeItem('laf_username');
    setUser(null);
    setToken('');
    setConversations([]);
    setMessages([]);
  };

  if (loadingSession) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0e1117', color: '#4f75ff' }}>
        <div style={{ textAlign: 'center' }}>
          <img
            src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRgPneYG2HNT8jsgsviQT-3j0Mj4tN_xUqwl9a9KYP9YE5Bu8TVGPXSLDI&s=10"
            alt="LAF Logo"
            style={{ width: '70px', height: '70px', borderRadius: '50%', marginBottom: '16px', border: '2px solid #4f75ff', boxShadow: '0 0 20px rgba(79, 117, 255, 0.4)' }}
          />
          <h2 style={{ fontFamily: 'var(--font-title)', color: '#fff' }}>Mounting LAF AI Cluster...</h2>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: '100dvh', overflow: 'hidden' }}>
      {/* Mobile App Instant Update Notification Banner */}
      <MobileUpdateNotification />

      {/* Passwordless Login Modal if unauthenticated */}
      {!user && <LoginModal onLogin={handleLogin} />}

      {/* Floating Top-Left Bar */}
      {user && (
        <Header
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          startNewChat={startNewChat}
          setActiveTab={setActiveTab}
        />
      )}

      {/* Floating Top-Right User Circle Avatar & Settings Menu */}
      {user && (
        <UserMenu
          user={user}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenDownloadApp={() => setIsDownloadAppOpen(true)}
          onOpenHelpFeedback={() => setIsHelpFeedbackOpen(true)}
          onClearAllConversations={handleClearAllConversations}
          onLogout={handleLogout}
          onOpenMemoryVault={() => setActiveTab('memory')}
          onOpenLiveSymbiosis={() => { setActiveTab('chat'); setIsLiveSymbiosisOpen(true); }}
          onOpenProactiveInsights={() => { setActiveTab('chat'); setIsProactiveOpen(true); }}
          onOpenAgency={() => { setActiveTab('chat'); setIsAgencyOpen(true); }}
          insightsCount={insightsCount}
          synthesisMode={synthesisMode}
          onToggleSynthesis={() => setSynthesisMode(v => !v)}
          redTeamMode={redTeamMode}
          onToggleRedTeam={() => setRedTeamMode(v => !v)}
          nuanceMode={nuanceMode}
          onChangeNuanceMode={(mode) => { setNuanceMode(mode); setManualNuanceMode(mode); }}
        />
      )}

      {/* Collapsible Floating Sidebar (Reduced Size, User Profile & Settings Moved to Top Right) */}
      {user && (
        <Navigation
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          conversations={conversations}
          activeConvId={activeConvId}
          loadConversation={loadConversation}
          deleteConversation={deleteConversation}
          onClearAllConversations={handleClearAllConversations}
          startNewChat={startNewChat}
        />
      )}

      {/* Mobile & Click-Away Sidebar Backdrop */}
      {user && sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            zIndex: 950,
            transition: 'opacity 0.2s ease'
          }}
        />
      )}

      {/* Main Workspace Body */}
      {user && (
        <main style={{ width: '100%', height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {activeTab === 'chat' && (
            <ChatView
              user={user}
              token={token}
              customApiKey={customApiKey}
              activeConvId={activeConvId}
              setActiveConvId={setActiveConvId}
              messages={messages}
              setMessages={setMessages}
              fetchConversations={() => fetchConversations(token, user?.username)}
              onOpenMemoryVault={() => setActiveTab('memory')}
              synthesisMode={synthesisMode}
              redTeamMode={redTeamMode}
              isLiveSymbiosisOpen={isLiveSymbiosisOpen}
              setIsLiveSymbiosisOpen={setIsLiveSymbiosisOpen}
              isAgencyOpen={isAgencyOpen}
              setIsAgencyOpen={setIsAgencyOpen}
              isProactiveOpen={isProactiveOpen}
              setIsProactiveOpen={setIsProactiveOpen}
              onInsightsCountChange={setInsightsCount}
            />
          )}
          {activeTab === 'media' && <div style={{ paddingTop: '60px', height: '100%' }}><MediaStudio token={token} /></div>}
          {activeTab === 'trends' && <div style={{ paddingTop: '60px', height: '100%' }}><TrendsView /></div>}
          {activeTab === 'memory' && (
            <div className="memory-vault-wrapper">
              <MemoryVault user={user} token={token} onBackToChat={() => setActiveTab('chat')} />
            </div>
          )}
          {activeTab === 'security' && <div style={{ paddingTop: '60px', height: '100%' }}><SecurityVault token={token} /></div>}
        </main>
      )}

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        user={user}
        onLogout={handleLogout}
        customApiKey={customApiKey}
        setCustomApiKey={setCustomApiKey}
        theme={theme}
        setTheme={setTheme}
      />

      {/* Download App Modal */}
      <DownloadAppModal
        isOpen={isDownloadAppOpen}
        onClose={() => setIsDownloadAppOpen(false)}
      />

      {/* Help & Feedback Modal */}
      <HelpFeedbackModal
        isOpen={isHelpFeedbackOpen}
        onClose={() => setIsHelpFeedbackOpen(false)}
        token={token}
      />
    </div>
  );
}
