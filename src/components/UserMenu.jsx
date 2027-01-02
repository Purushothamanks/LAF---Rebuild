import React, { useState, useRef, useEffect } from 'react';
import { Settings, HelpCircle, Smartphone, Share2, Trash2, LogOut, Brain, Eye, Maximize2, Minimize2 } from 'lucide-react';
import { toggleAppFullscreen } from '../utils/liveSync';

export default function UserMenu({
  user,
  onOpenSettings,
  onOpenDownloadApp,
  onOpenHelpFeedback,
  onClearAllConversations,
  onLogout,
  onOpenMemoryVault,
  onOpenLiveSymbiosis
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const syncFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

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

          {/* User-Facing AI Tools (Cleanly housed in User Menu) */}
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

          {/* Full Screen / Fit Screen Toggle (Desktop & Mobile) */}
          <button
            type="button"
            className="user-menu-item"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              toggleAppFullscreen();
            }}
          >
            {isFullscreen ? (
              <Minimize2 style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
            ) : (
              <Maximize2 style={{ width: '16px', height: '16px', color: 'var(--ds-blue)' }} />
            )}
            <span>{isFullscreen ? 'Fit Screen' : 'Full Screen'}</span>
          </button>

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
