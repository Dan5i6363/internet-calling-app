// Shared db export for Next.js App Router
const { dbStore } = require('../../server/db.js');

export interface User {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  avatarUrl?: string | null;
  bio?: string;
  lastSeenAt?: string | null;
  tokenVersion?: number;
  createdAt: string;
}

export interface DirectoryUser {
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  bio?: string;
  lastSeenAt?: string | null;
  nickname?: string | null;
}

export interface CallRecord {
  id: string;
  caller: string;
  callee: string;
  callType?: 'audio' | 'video';
  status: 'completed' | 'missed' | 'rejected' | 'busy' | 'failed';
  endReason?: string | null;
  startedAt: string;
  endedAt?: string;
  durationSeconds: number;
}

export interface MessageAttachment {
  name: string;
  mime: string;
  size: number;
  dataUrl: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: string;
  recipient: string;
  body: string;
  messageType: 'text' | 'image';
  attachment?: MessageAttachment | null;
  status: 'sent' | 'delivered' | 'read';
  deliveredAt?: string | null;
  readAt?: string | null;
  clientMsgId?: string | null;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  peerUsername: string;
  peerDisplayName: string;
  peerAvatarUrl?: string | null;
  peerLastSeenAt?: string | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  createdAt: string;
  unreadCount: number;
  isBlocked: boolean;
}

export { dbStore };
