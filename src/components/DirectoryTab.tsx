'use client';

import React, { useState } from 'react';
import {
  Search,
  Phone,
  Video,
  MessageSquare,
  UserPlus,
  UserMinus,
  ShieldBan,
  ShieldCheck,
  Radio,
} from 'lucide-react';
import { DirectoryUser } from '../lib/db';
import { UserAvatar } from './UserAvatar';

interface DirectoryTabProps {
  users: Array<DirectoryUser & { isBlocked?: boolean }>;
  contacts: DirectoryUser[];
  onlineUsers: Set<string>;
  userStates: Record<string, string>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onStartCall: (targetUsername: string, callType?: 'audio' | 'video') => void;
  onOpenChat: (targetUsername: string) => void;
  onToggleContact: (username: string, isContact: boolean) => void;
  onToggleBlock: (username: string, isBlocked: boolean) => void;
  isCallingDisabled: boolean;
}

function formatLastSeen(iso?: string | null): string {
  if (!iso) return 'Offline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Offline';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const DirectoryTab: React.FC<DirectoryTabProps> = ({
  users,
  contacts,
  onlineUsers,
  userStates,
  searchQuery,
  onSearchChange,
  onStartCall,
  onOpenChat,
  onToggleContact,
  onToggleBlock,
  isCallingDisabled,
}) => {
  const [filter, setFilter] = useState<'all' | 'contacts'>('all');
  const contactSet = new Set(contacts.map((c) => c.username));

  const displayUsers = filter === 'contacts'
    ? users.filter((u) => contactSet.has(u.username))
    : users;

  return (
    <div className="flex flex-col h-full space-y-4 p-4 max-w-3xl mx-auto w-full overflow-hidden">
      <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold">
            <Radio className="h-4 w-4 animate-pulse" />
            <span>Contacts &amp; Live WebRTC Calling</span>
          </div>
          <span className="text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full">
            ₹0 Free
          </span>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Saved contacts are shared with SAM (only non-blocked contacts) when SAM integration is enabled.
        </p>
      </div>

      {/* Filter Pills + Search */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search usernames or display names..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500/60"
          />
        </div>
        <div className="flex p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold shrink-0">
          <button
            onClick={() => setFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl transition-colors ${
              filter === 'all'
                ? 'bg-emerald-500 text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            All ({users.length})
          </button>
          <button
            onClick={() => setFilter('contacts')}
            className={`px-3.5 py-1.5 rounded-xl transition-colors ${
              filter === 'contacts'
                ? 'bg-emerald-500 text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Contacts ({contacts.length})
          </button>
        </div>
      </div>

      {/* User List */}
      <div className="flex-1 overflow-y-auto space-y-2 pr-1">
        {displayUsers.length === 0 ? (
          <div className="text-center py-12 text-slate-500 dark:text-slate-400 text-sm">
            {filter === 'contacts'
              ? 'No saved contacts yet. Add contacts from the All tab.'
              : searchQuery
              ? 'No registered users match your search.'
              : 'No other users registered yet.'}
          </div>
        ) : (
          displayUsers.map((u) => {
            const isOnline = onlineUsers.has(u.username);
            const state = userStates[u.username] || 'idle';
            const isBusy = state !== 'idle';
            const isContact = contactSet.has(u.username);
            const isBlocked = Boolean(u.isBlocked);

            return (
              <div
                key={u.username}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/30 transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    displayName={u.displayName}
                    username={u.username}
                    avatarUrl={u.avatarUrl}
                    online={isOnline && !isBlocked}
                    busy={isBusy}
                    showPresence={!isBlocked}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {u.displayName}
                      </h4>
                      {isContact && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                          Contact
                        </span>
                      )}
                      {isBlocked && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-500 font-semibold">
                          Blocked
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>@{u.username}</span>
                      <span>•</span>
                      <span
                        className={
                          isBlocked
                            ? 'text-rose-500'
                            : isOnline
                            ? isBusy
                              ? 'text-amber-500 font-medium'
                              : 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : ''
                        }
                      >
                        {isBlocked
                          ? 'Blocked'
                          : isOnline
                          ? isBusy
                            ? 'On Call'
                            : 'Online'
                          : formatLastSeen(u.lastSeenAt)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onToggleContact(u.username, isContact)}
                    title={isContact ? 'Remove contact' : 'Add to contacts'}
                    aria-label={isContact ? `Remove ${u.username} from contacts` : `Add ${u.username} to contacts`}
                    className="h-9 w-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-500 transition-colors"
                  >
                    {isContact ? <UserMinus className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                  </button>

                  <button
                    onClick={() => onToggleBlock(u.username, isBlocked)}
                    title={isBlocked ? 'Unblock user' : 'Block user'}
                    aria-label={isBlocked ? `Unblock ${u.username}` : `Block ${u.username}`}
                    className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                      isBlocked
                        ? 'bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-rose-500'
                    }`}
                  >
                    {isBlocked ? <ShieldCheck className="h-4 w-4" /> : <ShieldBan className="h-4 w-4" />}
                  </button>

                  <button
                    disabled={isBlocked}
                    onClick={() => onOpenChat(u.username)}
                    aria-label={`Message ${u.displayName}`}
                    title="Send message"
                    className="h-9 w-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-emerald-500 hover:text-white disabled:opacity-35 transition-colors"
                  >
                    <MessageSquare className="h-4 w-4" />
                  </button>

                  <button
                    disabled={isCallingDisabled || !isOnline || isBusy || isBlocked}
                    onClick={() => onStartCall(u.username, 'audio')}
                    aria-label={`Audio call ${u.displayName}`}
                    title="Free WebRTC Audio Call"
                    className="h-9 w-9 rounded-full flex items-center justify-center bg-emerald-500 text-white shadow-sm hover:bg-emerald-400 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors"
                  >
                    <Phone className="h-4 w-4" />
                  </button>

                  <button
                    disabled={isCallingDisabled || !isOnline || isBusy || isBlocked}
                    onClick={() => onStartCall(u.username, 'video')}
                    aria-label={`Video call ${u.displayName}`}
                    title="Free WebRTC Video Call"
                    className="h-9 w-9 rounded-full flex items-center justify-center bg-sky-500 text-white shadow-sm hover:bg-sky-400 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors"
                  >
                    <Video className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
