'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Send,
  Phone,
  Video,
  ArrowLeft,
  Image as ImageIcon,
  Check,
  CheckCheck,
  Loader2,
  MessageSquare,
  X,
  ShieldBan,
  ChevronUp,
} from 'lucide-react';
import { ChatMessage, ConversationSummary } from '../lib/db';
import { UserAvatar } from './UserAvatar';

interface ChatsTabProps {
  currentUsername: string;
  conversations: ConversationSummary[];
  activePeer: string | null;
  messages: ChatMessage[];
  hasMoreMessages: boolean;
  loadingMessages: boolean;
  onlineUsers: Set<string>;
  userStates: Record<string, string>;
  typingUsers: Record<string, boolean>;
  onSelectPeer: (peerUsername: string | null) => void;
  onLoadOlder: () => void;
  onSendMessage: (
    to: string,
    body: string,
    attachment?: { name: string; dataUrl: string } | null
  ) => void;
  onTypingChange: (to: string, isTyping: boolean) => void;
  onStartCall: (peerUsername: string, callType: 'audio' | 'video') => void;
  isCallingDisabled: boolean;
  onNotify: (message: string, tone?: 'info' | 'error' | 'success') => void;
}

const MAX_IMAGE_BYTES = 256 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function formatLastSeen(iso?: string | null): string {
  if (!iso) return 'Offline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Offline';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Last seen just now';
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  return `Last seen ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const ChatsTab: React.FC<ChatsTabProps> = ({
  currentUsername,
  conversations,
  activePeer,
  messages,
  hasMoreMessages,
  loadingMessages,
  onlineUsers,
  userStates,
  typingUsers,
  onSelectPeer,
  onLoadOlder,
  onSendMessage,
  onTypingChange,
  onStartCall,
  isCallingDisabled,
  onNotify,
}) => {
  const [draft, setDraft] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<{
    name: string;
    dataUrl: string;
    size: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeConv = conversations.find((c) => c.peerUsername === activePeer) || null;
  const isPeerOnline = activePeer ? onlineUsers.has(activePeer) : false;
  const peerState = activePeer ? userStates[activePeer] || 'idle' : 'idle';
  const isPeerTyping = activePeer ? Boolean(typingUsers[activePeer]) : false;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activePeer]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activePeer) return;
    onTypingChange(activePeer, val.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      onTypingChange(activePeer, false);
    }, 2000);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type)) {
      onNotify('Only PNG, JPEG, WebP, or GIF images are supported.', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onNotify('Image must be 256 KB or smaller (zero-cost DB storage limit).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingAttachment({ name: file.name, dataUrl: reader.result, size: file.size });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeer) return;
    const trimmed = draft.trim();
    if (!trimmed && !pendingAttachment) return;
    onSendMessage(
      activePeer,
      trimmed,
      pendingAttachment ? { name: pendingAttachment.name, dataUrl: pendingAttachment.dataUrl } : null
    );
    setDraft('');
    setPendingAttachment(null);
    onTypingChange(activePeer, false);
  };

  const renderList = () => (
    <div
      className={`${
        activePeer ? 'hidden md:flex' : 'flex'
      } flex-col w-full md:w-80 lg:w-96 shrink-0 h-full border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60`}
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">Chats</h2>
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          {conversations.length} active
        </span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
        {conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full px-6 py-16 text-center text-slate-500 dark:text-slate-400">
            <MessageSquare className="h-9 w-9 mb-3 opacity-40" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No conversations yet
            </p>
            <p className="text-xs mt-1">
              Open the Contacts tab to find a Voipify user and start chatting or calling.
            </p>
          </div>
        ) : (
          conversations.map((conv) => {
            const isOnline = onlineUsers.has(conv.peerUsername);
            const isSelected = activePeer === conv.peerUsername;
            const isTyping = Boolean(typingUsers[conv.peerUsername]);
            return (
              <button
                key={conv.id}
                onClick={() => onSelectPeer(conv.peerUsername)}
                className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
                  isSelected
                    ? 'bg-emerald-500/10 dark:bg-emerald-500/15'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-900/70'
                }`}
              >
                <UserAvatar
                  displayName={conv.peerDisplayName}
                  username={conv.peerUsername}
                  avatarUrl={conv.peerAvatarUrl}
                  online={isOnline}
                  busy={(userStates[conv.peerUsername] || 'idle') !== 'idle'}
                  showPresence
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {conv.peerDisplayName || conv.peerUsername}
                    </span>
                    {conv.lastMessageAt && (
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                        {formatMessageTime(conv.lastMessageAt)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p
                      className={`text-xs truncate ${
                        isTyping
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {isTyping
                        ? 'typing...'
                        : conv.lastMessagePreview || `@${conv.peerUsername}`}
                    </p>
                    {conv.unreadCount > 0 && (
                      <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-bold flex items-center justify-center">
                        {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  const renderThread = () => {
    if (!activePeer) {
      return (
        <div className="hidden md:flex flex-1 flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 p-8 text-center">
          <div className="h-16 w-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500 mb-4">
            <MessageSquare className="h-8 w-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">Voipify Messaging</h3>
          <p className="text-xs max-w-sm mt-1">
            Select a chat on the left to exchange real-time messages, small images (up to 256 KB),
            and start peer-to-peer WebRTC voice or video calls.
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-1 flex-col h-full min-w-0 bg-slate-50 dark:bg-slate-950">
        {/* Chat Header */}
        <div className="px-3 md:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 backdrop-blur flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => onSelectPeer(null)}
              aria-label="Back to chats"
              className="md:hidden h-9 w-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <UserAvatar
              displayName={activeConv?.peerDisplayName || activePeer}
              username={activePeer}
              avatarUrl={activeConv?.peerAvatarUrl}
              online={isPeerOnline}
              busy={peerState !== 'idle'}
              showPresence
              size="sm"
            />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {activeConv?.peerDisplayName || activePeer}
              </h3>
              <p className="text-[11px] truncate text-slate-500 dark:text-slate-400">
                {isPeerTyping ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    typing...
                  </span>
                ) : isPeerOnline ? (
                  peerState !== 'idle' ? (
                    <span className="text-amber-500">On a call</span>
                  ) : (
                    <span className="text-emerald-600 dark:text-emerald-400">Online</span>
                  )
                ) : (
                  formatLastSeen(activeConv?.peerLastSeenAt)
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              disabled={isCallingDisabled || !isPeerOnline || peerState !== 'idle' || activeConv?.isBlocked}
              onClick={() => onStartCall(activePeer, 'audio')}
              title={!isPeerOnline ? 'User is offline' : 'Start voice call'}
              aria-label={`Voice call ${activePeer}`}
              className="h-9 w-9 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Phone className="h-4 w-4" />
            </button>
            <button
              disabled={isCallingDisabled || !isPeerOnline || peerState !== 'idle' || activeConv?.isBlocked}
              onClick={() => onStartCall(activePeer, 'video')}
              title={!isPeerOnline ? 'User is offline' : 'Start video call'}
              aria-label={`Video call ${activePeer}`}
              className="h-9 w-9 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-sky-600 dark:text-sky-400 hover:bg-sky-500 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Video className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Messages Scroll Area */}
        <div className="flex-1 overflow-y-auto px-3 md:px-6 py-4 space-y-2">
          {hasMoreMessages && (
            <div className="flex justify-center mb-2">
              <button
                onClick={onLoadOlder}
                disabled={loadingMessages}
                className="flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500/50"
              >
                {loadingMessages ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ChevronUp className="h-3 w-3" />
                )}
                <span>Load older messages</span>
              </button>
            </div>
          )}

          {loadingMessages && messages.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              <span className="text-xs">Loading history...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-500 dark:text-slate-400">
              Say hi to @{activePeer}. Messages are stored on your Voipify database (not end-to-end encrypted yet).
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.sender.toLowerCase() === currentUsername.toLowerCase();
              return (
                <div
                  key={msg.id}
                  className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] md:max-w-[65%] rounded-2xl px-3.5 py-2 shadow-sm text-sm ${
                      isMine
                        ? 'bg-emerald-600 text-white rounded-br-sm'
                        : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-bl-sm'
                    }`}
                  >
                    {msg.attachment?.dataUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={msg.attachment.dataUrl}
                        alt={msg.attachment.name || 'Shared image'}
                        className="rounded-xl mb-1.5 max-h-64 w-auto object-contain bg-black/10"
                      />
                    )}
                    {msg.body && (
                      <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.body}</p>
                    )}
                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                        isMine ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      <span>{formatMessageTime(msg.createdAt)}</span>
                      {isMine && (
                        msg.status === 'read' ? (
                          <CheckCheck className="h-3.5 w-3.5 text-sky-200" aria-label="Read" />
                        ) : msg.status === 'delivered' ? (
                          <CheckCheck className="h-3.5 w-3.5 text-emerald-100" aria-label="Delivered" />
                        ) : (
                          <Check className="h-3.5 w-3.5 text-emerald-200" aria-label="Sent" />
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Attachment Preview */}
        {pendingAttachment && (
          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pendingAttachment.dataUrl}
              alt={pendingAttachment.name}
              className="h-12 w-12 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                {pendingAttachment.name}
              </p>
              <p className="text-[10px] text-slate-500">
                {Math.round(pendingAttachment.size / 1024)} KB • max 256 KB
              </p>
            </div>
            <button
              onClick={() => setPendingAttachment(null)}
              aria-label="Remove image"
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Composer */}
        {activeConv?.isBlocked ? (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-center gap-2 text-xs text-rose-500">
            <ShieldBan className="h-4 w-4" />
            <span>You have blocked this user. Unblock in Contacts or Settings to send messages.</span>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="p-2.5 md:p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 flex items-end gap-2 shrink-0"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach small image (max 256 KB)"
              aria-label="Attach image"
              className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-emerald-500 transition-colors"
            >
              <ImageIcon className="h-5 w-5" />
            </button>
            <textarea
              rows={1}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder="Write a message..."
              maxLength={4000}
              className="flex-1 resize-none max-h-28 px-3.5 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={!draft.trim() && !pendingAttachment}
              aria-label="Send message"
              className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0 bg-emerald-500 text-white hover:bg-emerald-400 disabled:opacity-40 transition-colors"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      {renderList()}
      {renderThread()}
    </div>
  );
};
