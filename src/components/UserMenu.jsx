import React, { useState, useRef, useEffect } from 'react';
import { Settings, HelpCircle, Smartphone, Share2, Trash2, LogOut, Brain, Eye, Bell, Terminal, Compass, Shield } from 'lucide-react';

export default function UserMenu({
  user,
  onOpenSettings,
  onOpenDownloadApp,
  onOpenHelpFeedback,
  onClearAllConversations,
  onLogout,
  onOpenMemoryVault,
  onOpenLiveSymbiosis,
  onOpenProactiveInsights,
  onOpenAgency,
  insightsCount = 0,
  synthesisMode = false,
  onToggleSynthesis,
  redTeamMode = false,
  onToggleRedTeam,
  nuanceMode = 'auto',
  onChangeNuanceMode
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);

  const isAppMode = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true ||
    document.referrer.includes('android-app://') ||
    new URLSearchParams(window.location.search).get('mode') === 'app'
  );

  // Compute first letter of username or display name (default to 'U' if not provided)
  const username = user?.username || user?.name || 'User';
  const userInitial = (username.trim().charAt(0) || 'U').toUpperCase();

  // Close menu on click outside or Escape key press
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="floating-user-menu" ref={menuRef}>
      {/* Top Right Circle Avatar Trigger with User's First Letter */}
      <button
        type="button"
        className="floating-user-circle-btn"
        onClick={() => setIsOpen(!isOpen)}
        title={username ? `${username} • Settings & Profile` : "Settings & Profile"}
        aria-label="User profile and settings"
        aria-haspopup="true"
        aria-expanded={isOpen}
      >
        <span className="user-circle-initial">{userInitial}</span>
      </button>

      {/* Floating Settings & Profile Popover Dropdown */}
      {isOpen && (
        <div className="user-settings-popover" role="menu">
          {/* User Profile Header Card */}
          <div className="user-menu-profile-header">
            <div className="user-menu-avatar-small" aria-hidden="true">
              {userInitial}
            </div>
            <div className="user-menu-user-info">
              <div className="user-menu-username">{username}</div>
              <div className="user-menu-handle">@{username.toLowerCase()}</div>
            </div>
          </div>

          {/* Primary Settings Option (Prominently Featured) */}
          <button
            type="button"
            className="user-menu-item user-menu-settings-btn"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              if (onOpenSettings) onOpenSettings();
            }}
          >
            <Settings style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
            <span>Settings</span>
          </button>

          {/* Autonomous 8-Pillar Tools (Cleanly housed in User Menu) */}
          {onOpenMemoryVault && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenMemoryVault();
              }}
            >
              <Brain style={{ width: '16px', height: '16px', color: '#38bdf8' }} />
              <span>Knowledge Graph &amp; Vault</span>
            </button>
          )}

          {onOpenLiveSymbiosis && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenLiveSymbiosis();
              }}
            >
              <Eye style={{ width: '16px', height: '16px', color: '#60a5fa' }} />
              <span>Live Co-Pilot</span>
            </button>
          )}

          {onOpenProactiveInsights && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenProactiveInsights();
              }}
            >
              <Bell style={{ width: '16px', height: '16px', color: '#fbbf24' }} />
              <span>Proactive Insights{insightsCount > 0 ? ` (${insightsCount})` : ''}</span>
            </button>
          )}

          {onOpenAgency && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenAgency();
              }}
            >
              <Terminal style={{ width: '16px', height: '16px', color: '#34d399' }} />
              <span>Workspace Agency</span>
            </button>
          )}

          {(onToggleSynthesis || onToggleRedTeam || onChangeNuanceMode) && (
            <div style={{ padding: '6px 10px', borderTop: '1px solid var(--ds-border)', borderBottom: '1px solid var(--ds-border)', margin: '4px 0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', gap: '6px' }}>
                {onToggleSynthesis && (
                  <button
                    type="button"
                    onClick={onToggleSynthesis}
                    style={{
                      flex: 1,
                      padding: '4px 6px',
                      borderRadius: '6px',
                      fontSize: '0.72rem',
                      fontWeight: '600',
                      cursor: 'pointer',
                      border: `1px solid ${synthesisMode ? 'rgba(168,85,247,0.55)' : 'var(--ds-border)'}`,
                      background: synthesisMode ? 'rgba(168,85,247,0.2)' : 'transparent',
                      color: synthesisMode ? '#d8b4fe' : 'var(--ds-text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px'
                    }}
                  >
                    <Compass style={{ width: '12px' }} /> Synthesis
                  </button>
                )}
                {onToggleRedTeam && (
                  <button
                    type="button"
                    onClick={onToggleRedTeam}
                    style={{
                      flex: 1,
                      padding: '4px 6px',
                      borderRadius: '6px',
                      fontSize: '0.72rem',
                      fontWeight: '600',
                      cursor: 'pointer',
                      border: `1px solid ${redTeamMode ? 'rgba(16,185,129,0.55)' : 'var(--ds-border)'}`,
                      background: redTeamMode ? 'rgba(16,185,129,0.2)' : 'transparent',
                      color: redTeamMode ? '#6ee7b7' : 'var(--ds-text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px'
                    }}
                  >
                    <Shield style={{ width: '12px' }} /> Red-Team
                  </button>
                )}
              </div>
              {onChangeNuanceMode && (
                <select
                  value={nuanceMode}
                  onChange={(e) => onChangeNuanceMode(e.target.value)}
                  aria-label="Nuance mode"
                  style={{
                    width: '100%',
                    padding: '4px 8px',
                    borderRadius: '6px',
                    fontSize: '0.73rem',
                    background: 'var(--ds-bg-card)',
                    border: '1px solid var(--ds-border)',
                    color: 'var(--ds-text-primary)'
                  }}
                >
                  <option value="auto">Nuance: Auto</option>
                  <option value="urgent">Nuance: Urgent Debug</option>
                  <option value="deep">Nuance: Deep Design</option>
                  <option value="creative">Nuance: Creative Flow</option>
                </select>
              )}
            </div>
          )}

          {/* Help & Feedback Option */}
          {onOpenHelpFeedback && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenHelpFeedback();
              }}
            >
              <HelpCircle style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
              <span>Help & Feedback</span>
            </button>
          )}


          {/* Download / Share Application Option */}
          {onOpenDownloadApp && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onOpenDownloadApp();
              }}
            >
              {isAppMode ? (
                <Share2 style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
              ) : (
                <Smartphone style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
              )}
              <span>{isAppMode ? 'Share app' : 'Download app'}</span>
            </button>
          )}

          {/* Clear All Chats Option */}
          {onClearAllConversations && (
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onClearAllConversations();
              }}
              style={{ color: '#f87171' }}
            >
              <Trash2 style={{ width: '16px', height: '16px', color: '#f87171' }} />
              <span>Clear all chats</span>
            </button>
          )}

          {/* Log Out Option */}
          {onLogout && (
            <button
              type="button"
              className="user-menu-item logout-item"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onLogout();
              }}
            >
              <LogOut style={{ width: '16px', height: '16px' }} />
              <span>Log out</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
