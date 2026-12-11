import React, { useState, useEffect } from 'react';
import { Shield, Terminal, Check, X, Play, RefreshCw, AlertTriangle, GitBranch, Activity, Cloud, Key, FileCode } from 'lucide-react';
import { apiUrl } from '../api';
import {
  getCloudAgencyConfig,
  saveCloudAgencyConfig,
  listCloudActions,
  proposeCloudAction,
  approveCloudAction,
  rejectCloudAction
} from '../utils/cloudAgencyEngine';

/**
 * Bounded Workspace Agency Panel (#8)
 * Dual-mode:
 *  - Local Mode: uses Express /api/agency/* when running locally/VPS
 *  - 24/7 Cloud Mode: uses GitHub REST API + GitHub Actions directly from lafsai.web.app
 *    with PAT & audit logs encrypted via Supabase E2EE sync.
 */
export default function AgencyPanel({ isOpen, onClose, token, username = 'User' }) {
  const [mode, setMode] = useState('cloud'); // 'cloud' | 'local'
  const [localBackendAvailable, setLocalBackendAvailable] = useState(false);
  const [actions, setActions] = useState([]);
  const [workspaceRoots, setWorkspaceRoots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Cloud GitHub config state
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [cloudCfg, setCloudCfg] = useState(() => getCloudAgencyConfig(username));
  const [cfgSavedNotice, setCfgSavedNotice] = useState(false);

  // Proposal inputs
  const [readFilePath, setReadFilePath] = useState('package.json');
  const [commitMsg, setCommitMsg] = useState('');
  const [branchName, setBranchName] = useState('');
  const [commitFilePath, setCommitFilePath] = useState('');
  const [commitFileContent, setCommitFileContent] = useState('');
  const [showFileCommitForm, setShowFileCommitForm] = useState(false);

  const loadAgencyState = async () => {
    setLoading(true);
    setErrorMsg('');

    let localOk = false;
    if (token) {
      try {
        const [catRes, actRes] = await Promise.all([
          fetch(apiUrl('/api/agency/catalog'), { headers: { 'Authorization': `Bearer ${token}` } }),
          fetch(apiUrl('/api/agency/actions'), { headers: { 'Authorization': `Bearer ${token}` } })
        ]);
        const catCt = catRes.headers.get('content-type') || '';
        const actCt = actRes.headers.get('content-type') || '';
        if (catRes.ok && catCt.includes('application/json') && actRes.ok && actCt.includes('application/json')) {
          const catData = await catRes.json();
          const actData = await actRes.json();
          localOk = true;
          setLocalBackendAvailable(true);
          if (mode === 'local') {
            if (catData.success) setWorkspaceRoots(catData.workspaceRoots || []);
            if (actData.success) setActions(actData.actions || []);
          }
        }
      } catch {}
    }

    if (!localOk) {
      setLocalBackendAvailable(false);
      if (mode === 'local') setMode('cloud');
    }

    if (!localOk || mode === 'cloud') {
      setCloudCfg(getCloudAgencyConfig(username));
      setActions(listCloudActions(username));
    }
    setLoading(false);
  };

  useEffect(() => {
    if (isOpen) loadAgencyState();
  }, [isOpen, mode, username]);

  const handleSaveCloudConfig = (e) => {
    e.preventDefault();
    const saved = saveCloudAgencyConfig(username, cloudCfg);
    setCloudCfg(saved);
    setCfgSavedNotice(true);
    setTimeout(() => setCfgSavedNotice(false), 2000);
  };

  const triggerAction = async (actionType, params = {}) => {
    setErrorMsg('');
    setLoading(true);
    try {
      if (mode === 'cloud') {
        await proposeCloudAction(username, { actionType, params });
        setActions(listCloudActions(username));
      } else {
        const res = await fetch(apiUrl('/api/agency/propose'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ actionType, params, autoRunSafe: true })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setErrorMsg(data.error || 'Action failed.');
        } else {
          await loadAgencyState();
        }
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDecision = async (id, approve) => {
    setLoading(true);
    setErrorMsg('');
    try {
      if (mode === 'cloud') {
        if (approve) await approveCloudAction(username, id);
        else rejectCloudAction(username, id);
        setActions(listCloudActions(username));
      } else {
        const endpoint = approve ? `/api/agency/approve/${id}` : `/api/agency/reject/${id}`;
        const res = await fetch(apiUrl(endpoint), {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setErrorMsg(data.error || 'Decision failed.');
        }
        await loadAgencyState();
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-floating-card" style={{ maxWidth: '820px', width: '95vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--ds-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {mode === 'cloud' ? <Cloud style={{ width: '18px', color: '#38bdf8' }} /> : <Shield style={{ width: '18px', color: '#34d399' }} />}
            <div>
              <div style={{ fontWeight: '700', fontSize: '0.96rem', color: '#fff' }}>
                {mode === 'cloud' ? '24/7 Cloud Workspace Agency (GitHub + CI)' : 'Local Bounded Workspace Agency'}
              </div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                {mode === 'cloud'
                  ? `Repo: ${cloudCfg.owner}/${cloudCfg.repo}@${cloudCfg.branch} • Synced E2EE via Supabase`
                  : `Root Jail: ${workspaceRoots[0] || 'LAF-Rebuild'} • Tier 1-2 Auto • Tier 3 HITL`}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {localBackendAvailable && (
              <div style={{ display: 'flex', background: 'rgba(0,0,0,0.35)', borderRadius: '8px', padding: '2px', border: '1px solid rgba(255,255,255,0.1)' }}>
                <button
                  type="button"
                  onClick={() => setMode('cloud')}
                  style={{ padding: '4px 8px', borderRadius: '6px', border: 'none', fontSize: '0.72rem', fontWeight: '600', cursor: 'pointer', background: mode === 'cloud' ? '#2563eb' : 'transparent', color: mode === 'cloud' ? '#fff' : '#94a3b8' }}
                >
                  Cloud 24/7
                </button>
                <button
                  type="button"
                  onClick={() => setMode('local')}
                  style={{ padding: '4px 8px', borderRadius: '6px', border: 'none', fontSize: '0.72rem', fontWeight: '600', cursor: 'pointer', background: mode === 'local' ? '#10b981' : 'transparent', color: mode === 'local' ? '#052e16' : '#94a3b8' }}
                >
                  Local Disk
                </button>
              </div>
            )}
            {mode === 'cloud' && (
              <button
                type="button"
                onClick={() => setShowCloudConfig(!showCloudConfig)}
                title="Configure GitHub Repo & Token"
                style={{ padding: '5px 9px', borderRadius: '8px', border: '1px solid rgba(56,189,248,0.35)', background: 'rgba(56,189,248,0.12)', color: '#7dd3fc', fontSize: '0.73rem', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Key style={{ width: '13px' }} /> {cloudCfg.githubToken ? 'Token Set' : 'Setup Token'}
              </button>
            )}
            <button type="button" onClick={loadAgencyState} title="Refresh" style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
              <RefreshCw style={{ width: '16px', animation: loading ? 'spin 1s linear infinite' : 'none' }} />
            </button>
            <button type="button" onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
              <X style={{ width: '18px' }} />
            </button>
          </div>
        </div>

        <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {errorMsg && (
            <div style={{ padding: '8px 12px', borderRadius: '8px', background: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5', fontSize: '0.8rem' }}>
              {errorMsg}
            </div>
          )}

          {/* Cloud GitHub Token & Repo Configuration */}
          {mode === 'cloud' && showCloudConfig && (
            <form onSubmit={handleSaveCloudConfig} style={{ padding: '12px', borderRadius: '10px', background: 'rgba(56, 189, 248, 0.08)', border: '1px solid rgba(56, 189, 248, 0.28)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: '700', color: '#7dd3fc' }}>
                GitHub Cloud Agency Config (Encrypted AES-256-GCM in Supabase Vault)
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={cloudCfg.owner}
                  onChange={(e) => setCloudCfg({ ...cloudCfg, owner: e.target.value })}
                  placeholder="GitHub Owner"
                  style={{ flex: 1, minWidth: '120px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                />
                <input
                  type="text"
                  value={cloudCfg.repo}
                  onChange={(e) => setCloudCfg({ ...cloudCfg, repo: e.target.value })}
                  placeholder="Repository"
                  style={{ flex: 1, minWidth: '140px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                />
                <input
                  type="text"
                  value={cloudCfg.branch}
                  onChange={(e) => setCloudCfg({ ...cloudCfg, branch: e.target.value })}
                  placeholder="Branch"
                  style={{ width: '100px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                />
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <input
                  type="password"
                  value={cloudCfg.githubToken}
                  onChange={(e) => setCloudCfg({ ...cloudCfg, githubToken: e.target.value })}
                  placeholder="GitHub PAT (contents + actions read/write for Tier 2-3 writes)"
                  style={{ flex: 1, minWidth: '220px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                />
                <button type="submit" style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', background: '#0284c7', color: '#fff', fontSize: '0.78rem', fontWeight: '600', cursor: 'pointer' }}>
                  {cfgSavedNotice ? 'Saved E2EE!' : 'Save Config'}
                </button>
              </div>
            </form>
          )}

          {/* Tier 1 & 2 Quick Actions */}
          <div>
            <div style={{ fontSize: '0.74rem', fontWeight: '700', textTransform: 'uppercase', color: '#94a3b8', marginBottom: '8px' }}>
              Autonomous Read &amp; Verification Checks (Tier 1–2)
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
              {(mode === 'cloud'
                ? [
                    { type: 'cloud_health_check', label: '24/7 Stack Health', icon: Activity },
                    { type: 'cloud_git_log', label: 'Recent Commits', icon: GitBranch },
                    { type: 'cloud_actions_status', label: 'CI Runs', icon: Terminal },
                    { type: 'cloud_run_ci', label: 'Run Cloud Tests & Build', icon: Play }
                  ]
                : [
                    { type: 'health_check', label: 'System Health', icon: Activity },
                    { type: 'git_status', label: 'Git Status', icon: GitBranch },
                    { type: 'git_diff', label: 'Git Diff Stat', icon: Terminal },
                    { type: 'run_tests', label: 'Run Backend Tests', icon: Play }
                  ]
              ).map((btn) => {
                const Icon = btn.icon;
                return (
                  <button
                    key={btn.type}
                    type="button"
                    disabled={loading}
                    onClick={() => triggerAction(btn.type)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '8px',
                      border: '1px solid rgba(79,117,255,0.35)',
                      background: 'rgba(79,117,255,0.14)',
                      color: '#93c5fd',
                      fontSize: '0.78rem',
                      fontWeight: '600',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <Icon style={{ width: '13px' }} /> {btn.label}
                  </button>
                );
              })}
            </div>

            {mode === 'cloud' && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={readFilePath}
                  onChange={(e) => setReadFilePath(e.target.value)}
                  placeholder="Repo file path (e.g., package.json)"
                  style={{ flex: 1, minWidth: '180px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                />
                <button
                  type="button"
                  disabled={loading || !readFilePath.trim()}
                  onClick={() => triggerAction('cloud_read_file', { filePath: readFilePath.trim() })}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid rgba(56,189,248,0.35)', background: 'rgba(56,189,248,0.14)', color: '#7dd3fc', fontSize: '0.76rem', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}
                >
                  <FileCode style={{ width: '13px' }} /> Read File
                </button>
              </div>
            )}
          </div>

          {/* Tier 3 Proposal Bar */}
          <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.25)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: '700', color: '#fbbf24', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <AlertTriangle style={{ width: '14px' }} /> Tier 3 Proposals (Queued for Mandatory HITL Approval)
            </div>

            {mode === 'cloud' ? (
              <>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="New branch name (e.g., feat/update)"
                    style={{ flex: 1, minWidth: '170px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                  />
                  <button
                    type="button"
                    disabled={loading || !branchName.trim()}
                    onClick={() => { triggerAction('cloud_create_branch', { branchName: branchName.trim() }); setBranchName(''); }}
                    style={{ padding: '6px 11px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.18)', color: '#fde68a', fontSize: '0.76rem', fontWeight: '600', cursor: 'pointer' }}
                  >
                    Queue New Branch
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowFileCommitForm(!showFileCommitForm)}
                    style={{ padding: '6px 11px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.18)', color: '#fde68a', fontSize: '0.76rem', fontWeight: '600', cursor: 'pointer' }}
                  >
                    {showFileCommitForm ? 'Hide File Commit' : 'Propose File Commit'}
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => triggerAction('cloud_deploy_hosting')}
                    style={{ padding: '6px 11px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.18)', color: '#fde68a', fontSize: '0.76rem', fontWeight: '600', cursor: 'pointer' }}
                  >
                    Queue Cloud Deploy
                  </button>
                </div>

                {showFileCommitForm && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' }}>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        value={commitFilePath}
                        onChange={(e) => setCommitFilePath(e.target.value)}
                        placeholder="Target path (e.g., docs/notes.md)"
                        style={{ flex: 1, minWidth: '160px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                      />
                      <input
                        type="text"
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder="Commit message..."
                        style={{ flex: 1, minWidth: '180px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem' }}
                      />
                    </div>
                    <textarea
                      value={commitFileContent}
                      onChange={(e) => setCommitFileContent(e.target.value)}
                      rows={3}
                      placeholder="Full updated file content..."
                      style={{ width: '100%', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.78rem', fontFamily: 'monospace' }}
                    />
                    <button
                      type="button"
                      disabled={loading || !commitFilePath.trim() || commitMsg.trim().length < 4}
                      onClick={() => {
                        triggerAction('cloud_commit_file', {
                          filePath: commitFilePath.trim(),
                          message: commitMsg.trim(),
                          content: commitFileContent
                        });
                        setShowFileCommitForm(false);
                        setCommitMsg('');
                      }}
                      style={{ alignSelf: 'flex-end', padding: '6px 12px', borderRadius: '8px', border: 'none', background: '#d97706', color: '#fff', fontSize: '0.76rem', fontWeight: '700', cursor: 'pointer' }}
                    >
                      Queue File Commit
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder="Commit message (queued as Tier 3)..."
                  style={{ flex: 1, minWidth: '200px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px 10px', color: '#fff', fontSize: '0.8rem' }}
                />
                <button
                  type="button"
                  disabled={loading || commitMsg.trim().length < 4}
                  onClick={() => { triggerAction('git_commit', { message: commitMsg.trim() }); setCommitMsg(''); }}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.18)', color: '#fde68a', fontSize: '0.78rem', fontWeight: '600', cursor: 'pointer' }}
                >
                  Queue Git Commit
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => triggerAction('deploy_firebase')}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.18)', color: '#fde68a', fontSize: '0.78rem', fontWeight: '600', cursor: 'pointer' }}
                >
                  Queue Firebase Deploy
                </button>
              </div>
            )}
          </div>

          {/* Action Queue & Encrypted Audit Log */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: '700', textTransform: 'uppercase', color: '#94a3b8' }}>
              Approval Queue &amp; Encrypted Audit Log ({actions.length})
            </div>
            {actions.length === 0 ? (
              <div style={{ color: '#64748b', fontSize: '0.82rem', padding: '12px 0' }}>
                No agency actions recorded yet. Run a Tier 1 check or queue a Tier 3 proposal above.
              </div>
            ) : (
              actions.map((act) => (
                <div
                  key={act.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.08)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{
                        fontSize: '0.68rem',
                        fontWeight: '700',
                        padding: '2px 7px',
                        borderRadius: '6px',
                        background: act.tier === 3 ? 'rgba(245,158,11,0.2)' : 'rgba(59,130,246,0.2)',
                        color: act.tier === 3 ? '#fbbf24' : '#60a5fa'
                      }}>
                        TIER {act.tier}
                      </span>
                      <strong style={{ color: '#fff', fontSize: '0.83rem' }}>{act.label}</strong>
                      <span style={{
                        fontSize: '0.7rem',
                        color: act.status === 'executed' ? '#34d399' : (act.status === 'pending' ? '#fbbf24' : '#f87171')
                      }}>
                        • {act.status.toUpperCase()}
                      </span>
                    </div>

                    {act.status === 'pending' && (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => handleDecision(act.id, true)}
                          style={{ padding: '4px 10px', borderRadius: '6px', border: 'none', background: '#10b981', color: '#052e16', fontSize: '0.74rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                        >
                          <Check style={{ width: '12px' }} /> Approve &amp; Run
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(act.id, false)}
                          style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid rgba(239,68,68,0.4)', background: 'transparent', color: '#f87171', fontSize: '0.74rem', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                        >
                          <X style={{ width: '12px' }} /> Reject
                        </button>
                      </div>
                    )}
                  </div>

                  {act.rollbackHint && (
                    <div style={{ fontSize: '0.71rem', color: '#64748b', marginTop: '4px' }}>
                      Rollback: <code>{act.rollbackHint}</code>
                    </div>
                  )}

                  {act.result && (act.result.stdout || act.result.stderr) && (
                    <pre style={{
                      marginTop: '6px',
                      padding: '8px',
                      borderRadius: '6px',
                      background: '#050811',
                      color: act.result.exitCode === 0 ? '#93c5fd' : '#fca5a5',
                      fontSize: '0.74rem',
                      maxHeight: '140px',
                      overflow: 'auto',
                      whiteSpace: 'pre-wrap'
                    }}>
                      {act.result.stdout || act.result.stderr}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
