'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  User,
  Moon,
  Sun,
  Bell,
  ShieldBan,
  Bot,
  KeyRound,
  Trash2,
  CheckCircle2,
  XCircle,
  Copy,
  Activity,
  LogOut,
  Camera,
  RefreshCw,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { DiagnosticsTab } from './DiagnosticsTab';
import { getNotificationPermission, requestNotificationPermission } from '../lib/notifications';

interface SettingsTabProps {
  token: string;
  currentUser: any;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onProfileUpdated: (user: any) => void;
  onSessionRotated: (newToken: string) => void;
  onUnblockUser: (username: string) => void;
  blockedUsers: Array<{ username: string; displayName: string; avatarUrl?: string | null }>;
  onNotify: (message: string, tone?: 'info' | 'error' | 'success') => void;
  pendingApprovalTrigger?: number;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  token,
  currentUser,
  theme,
  onToggleTheme,
  onProfileUpdated,
  onSessionRotated,
  onUnblockUser,
  blockedUsers,
  onNotify,
  pendingApprovalTrigger = 0,
}) => {
  const [section, setSection] = useState<'profile' | 'sam' | 'diagnostics'>('profile');

  // Profile state
  const [displayName, setDisplayName] = useState(currentUser?.displayName || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Notifications
  const [notifPerm, setNotifPerm] = useState<string>('default');

  // SAM state
  const [samTokens, setSamTokens] = useState<any[]>([]);
  const [samApprovals, setSamApprovals] = useState<any[]>([]);
  const [samAudit, setSamAudit] = useState<any[]>([]);
  const [newTokenName, setNewTokenName] = useState('SAM Local Assistant');
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [loadingSam, setLoadingSam] = useState(false);

  useEffect(() => {
    setNotifPerm(getNotificationPermission());
  }, []);

  useEffect(() => {
    setDisplayName(currentUser?.displayName || '');
    setBio(currentUser?.bio || '');
  }, [currentUser]);

  const loadSamData = useCallback(async () => {
    setLoadingSam(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [tRes, aRes, lRes] = await Promise.all([
        fetch('/api/sam/tokens', { headers }),
        fetch('/api/sam/approvals', { headers }),
        fetch('/api/sam/audit?limit=20', { headers }),
      ]);
      if (tRes.ok) {
        const d = await tRes.json();
        setSamTokens(d.tokens || []);
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setSamApprovals(d.approvals || []);
      }
      if (lRes.ok) {
        const d = await lRes.json();
        setSamAudit(d.logs || []);
      }
    } catch {
      // Ignore transient error
    } finally {
      setLoadingSam(false);
    }
  }, [token]);

  useEffect(() => {
    if (section === 'sam' || pendingApprovalTrigger > 0) {
      loadSamData();
    }
  }, [section, pendingApprovalTrigger, loadSamData]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ displayName, bio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      onProfileUpdated(data.profile);
      onNotify('Profile saved.', 'success');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 128 * 1024) {
      onNotify('Avatar image must be 128 KB or smaller.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      try {
        const res = await fetch('/api/profile', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ avatarUrl: reader.result }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Avatar update failed');
        onProfileUpdated(data.profile);
        onNotify('Avatar updated.', 'success');
      } catch (err: any) {
        onNotify(err.message, 'error');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    onNotify(
      res === 'granted' ? 'Notifications enabled.' : `Notification status: ${res}`,
      res === 'granted' ? 'success' : 'info'
    );
  };

  const handleLogoutAll = async () => {
    try {
      const res = await fetch('/api/auth/logout-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      localStorage.setItem('voipify_token', data.token);
      onSessionRotated(data.token);
      onNotify('All other sessions revoked.', 'success');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCreateSamToken = async () => {
    try {
      const res = await fetch('/api/sam/tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: newTokenName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create token');
      setRevealedToken(data.token);
      loadSamData();
      onNotify('SAM token created. Copy it now — it will not be shown again.', 'success');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleRevokeSamToken = async (id: string) => {
    try {
      const res = await fetch(`/api/sam/tokens/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to revoke token');
      loadSamData();
      onNotify('SAM token revoked.', 'success');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleApprovalDecision = async (id: string, decision: 'approved' | 'denied') => {
    try {
      const res = await fetch(`/api/sam/approvals/${id}/decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Decision failed');
      loadSamData();
      onNotify(`SAM request ${decision}.`, decision === 'approved' ? 'success' : 'info');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const pendingApprovals = samApprovals.filter((a) => a.status === 'pending');

  return (
    <div className="flex flex-col h-full p-4 max-w-3xl mx-auto w-full space-y-4 overflow-y-auto">
      {/* Sub-navigation */}
      <div className="flex p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold shrink-0">
        <button
          onClick={() => setSection('profile')}
          className={`flex-1 py-2 rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
            section === 'profile' ? 'bg-emerald-500 text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <User className="h-3.5 w-3.5" />
          <span>Profile &amp; App</span>
        </button>
        <button
          onClick={() => setSection('sam')}
          className={`flex-1 py-2 rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
            section === 'sam' ? 'bg-emerald-500 text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          <span>SAM Bridge</span>
          {pendingApprovals.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold">
              {pendingApprovals.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setSection('diagnostics')}
          className={`flex-1 py-2 rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
            section === 'diagnostics' ? 'bg-emerald-500 text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          <span>Diagnostics</span>
        </button>
      </div>

      {section === 'profile' && (
        <div className="space-y-4">
          {/* Profile Card */}
          <form
            onSubmit={handleSaveProfile}
            className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="flex items-center gap-4">
              <UserAvatar
                displayName={currentUser.displayName}
                username={currentUser.username}
                avatarUrl={currentUser.avatarUrl}
                size="lg"
              />
              <div className="space-y-1.5">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  @{currentUser.username}
                </p>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={handleAvatarUpload}
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-emerald-500 hover:text-white transition-colors"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>Upload Avatar (max 128 KB)</span>
                </button>
              </div>
            </div>

            <div className="grid gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={64}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  About / Bio
                </label>
                <input
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={200}
                  placeholder="Hey there! I am using Voipify."
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </form>

          {/* Preferences */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                {theme === 'dark' ? <Moon className="h-4 w-4 text-emerald-400" /> : <Sun className="h-4 w-4 text-amber-500" />}
                <span>Appearance</span>
              </div>
              <button
                onClick={onToggleTheme}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
              >
                {theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
              </button>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Bell className="h-4 w-4 text-sky-500" />
                <span>Desktop / Browser Notifications</span>
              </div>
              <button
                onClick={handleEnableNotifications}
                disabled={notifPerm === 'granted' || notifPerm === 'unsupported'}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-500/15 text-sky-600 dark:text-sky-400 disabled:opacity-60"
              >
                {notifPerm === 'granted' ? 'Enabled' : notifPerm === 'unsupported' ? 'Unsupported' : 'Enable'}
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <LogOut className="h-4 w-4 text-rose-500" />
                <span>Revoke Other Sessions</span>
              </div>
              <button
                onClick={handleLogoutAll}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 text-rose-500 border border-rose-500/30 hover:bg-rose-500/20"
              >
                Log Out Others
              </button>
            </div>
          </div>

          {/* Blocked Users */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldBan className="h-4 w-4 text-rose-500" />
              <span>Blocked Users ({blockedUsers.length})</span>
            </h3>
            {blockedUsers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No blocked users.</p>
            ) : (
              <div className="space-y-2">
                {blockedUsers.map((b) => (
                  <div
                    key={b.username}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {b.displayName} (@{b.username})
                    </span>
                    <button
                      onClick={() => onUnblockUser(b.username)}
                      className="text-xs font-semibold text-emerald-500 hover:underline"
                    >
                      Unblock
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'sam' && (
        <div className="space-y-4">
          {/* Pending Approvals */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Bot className="h-4 w-4 text-emerald-500" />
                <span>Pending SAM Approvals ({pendingApprovals.length})</span>
              </h3>
              <button
                onClick={loadSamData}
                className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-500"
                aria-label="Refresh SAM data"
              >
                <RefreshCw className={`h-4 w-4 ${loadingSam ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              SAM can never silently call or message anyone. Every outgoing action requires your explicit approval below.
            </p>

            {pendingApprovals.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 italic">No pending requests.</p>
            ) : (
              pendingApprovals.map((apr) => (
                <div
                  key={apr.id}
                  className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {apr.action === 'send_message'
                      ? `Send message to @${apr.targetUsername}`
                      : `Start ${apr.payload?.callType || 'audio'} call to @${apr.targetUsername}`}
                  </div>
                  {apr.payload?.body && (
                    <p className="text-xs bg-white/70 dark:bg-slate-950/70 rounded-lg p-2 text-slate-800 dark:text-slate-200">
                      &ldquo;{apr.payload.body}&rdquo;
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleApprovalDecision(apr.id, 'approved')}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-semibold hover:bg-emerald-400"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      onClick={() => handleApprovalDecision(apr.id, 'denied')}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-500 text-xs font-semibold hover:bg-rose-500/30"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Deny</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* API Tokens */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-sky-500" />
              <span>Scoped API Tokens</span>
            </h3>

            <div className="flex gap-2">
              <input
                type="text"
                value={newTokenName}
                onChange={(e) => setNewTokenName(e.target.value)}
                placeholder="Token label"
                className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                onClick={handleCreateSamToken}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 text-white text-xs font-semibold hover:bg-emerald-400"
              >
                Generate Token
              </button>
            </div>

            {revealedToken && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Copy this token into SAM&apos;s VOIPIFY_SAM_TOKEN env var (shown once only):
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-[11px] break-all font-mono bg-white dark:bg-slate-950 p-2 rounded-lg text-slate-800 dark:text-slate-200">
                    {revealedToken}
                  </code>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(revealedToken);
                      onNotify('Token copied.', 'success');
                    }}
                    className="p-2 rounded-lg bg-emerald-500 text-white"
                    aria-label="Copy token"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {samTokens.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">{t.name}</p>
                    <p className="text-[10px] text-slate-500">
                      {t.revokedAt ? 'Revoked' : `Active • ${t.scopes?.length || 0} scopes`}
                    </p>
                  </div>
                  {!t.revokedAt && (
                    <button
                      onClick={() => handleRevokeSamToken(t.id)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Revoke</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Audit Log */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Audit Log</h3>
            {samAudit.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No SAM activity yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto font-mono text-[11px]">
                {samAudit.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300"
                  >
                    <span className="truncate">
                      {entry.action} {entry.target ? `→ ${entry.target}` : ''}
                    </span>
                    <span
                      className={
                        entry.status === 'ok' || entry.status === 'approved'
                          ? 'text-emerald-500'
                          : entry.status === 'pending'
                          ? 'text-amber-500'
                          : 'text-rose-500'
                      }
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'diagnostics' && <DiagnosticsTab />}
    </div>
  );
};
