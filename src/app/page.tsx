'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  PhoneCall,
  Phone,
  MessageSquare,
  Users,
  Clock,
  Settings,
  LogOut,
  Download,
  Wifi,
  WifiOff,
  Sun,
  Moon,
  X,
  Bot,
} from 'lucide-react';
import { PhoneDialerApp } from '../components/telephony/PhoneDialerApp';
import { AuthScreen } from '../components/AuthScreen';
import { ChatsTab } from '../components/ChatsTab';
import { DirectoryTab } from '../components/DirectoryTab';
import { CallHistoryTab } from '../components/CallHistoryTab';
import { SettingsTab } from '../components/SettingsTab';
import { IncomingCallModal } from '../components/IncomingCallModal';
import { ActiveCallModal } from '../components/ActiveCallModal';
import { UserAvatar } from '../components/UserAvatar';
import { WebRTCClient, WebRTCDiagnostics, CallMediaType } from '../lib/webrtcClient';
import { CallLifecycleState, transitionCallState, isCallActive } from '../lib/callStateMachine';
import { toneGenerator } from '../lib/tones';
import { showLocalNotification } from '../lib/notifications';
import {
  CallRecord,
  ChatMessage,
  ConversationSummary,
  DirectoryUser,
} from '../lib/db';

type AppTab = 'chats' | 'calls' | 'contacts' | 'phone' | 'settings';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'error' | 'success';
}

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const [activeTab, setActiveTab] = useState<AppTab>('chats');
  const [wsStatus, setWsStatus] = useState<'connecting' | 'online' | 'offline'>('offline');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Directory, Contacts, Blocks & Presence
  const [registeredUsers, setRegisteredUsers] = useState<Array<DirectoryUser & { isBlocked?: boolean }>>([]);
  const [contacts, setContacts] = useState<DirectoryUser[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<Array<{ username: string; displayName: string; avatarUrl?: string | null }>>([]);
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
  const [userStates, setUserStates] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');

  // Messaging
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeChatPeer, setActiveChatPeer] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [typingUsers, setTypingUsers] = useState<Record<string, boolean>>({});

  // Call History & Active Call State
  const [callHistory, setCallHistory] = useState<CallRecord[]>([]);
  const [callState, setCallState] = useState<CallLifecycleState>('idle');
  const [callType, setCallType] = useState<CallMediaType>('audio');
  const [isOutgoing, setIsOutgoing] = useState(false);
  const [activePeer, setActivePeer] = useState<{ username: string; displayName: string } | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraEnabled, setIsCameraEnabled] = useState(false);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [mediaWarning, setMediaWarning] = useState<string | null>(null);

  const [incomingCall, setIncomingCall] = useState<{
    callId: string;
    callType: CallMediaType;
    callerUsername: string;
    callerDisplayName: string;
  } | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [diagnostics, setDiagnostics] = useState<WebRTCDiagnostics | null>(null);

  // SAM notification counter
  const [pendingSamBadge, setPendingSamBadge] = useState(0);
  const [samRefreshTrigger, setSamRefreshTrigger] = useState(0);

  // PWA Install prompt
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  // Refs for fresh state inside WS callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const intentionalCloseRef = useRef(false);
  const currentCallIdRef = useRef<string | null>(null);
  const callStateRef = useRef<CallLifecycleState>('idle');
  const callTypeRef = useRef<CallMediaType>('audio');
  const activeChatPeerRef = useRef<string | null>(null);
  const activeTabRef = useRef<AppTab>('chats');
  const lastSyncedAtRef = useRef<string | null>(null);
  const webrtcClientRef = useRef<WebRTCClient | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);
  const signalingHandlerRef = useRef<(msg: any) => void>(() => {});
  const typingClearTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);
  useEffect(() => {
    callTypeRef.current = callType;
  }, [callType]);
  useEffect(() => {
    activeChatPeerRef.current = activeChatPeer;
  }, [activeChatPeer]);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const notify = useCallback((message: string, tone: 'info' | 'error' | 'success' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('voipify_theme', next);
    if (next === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  };

  // 1. Initial auth check, theme & Service Worker registration
  useEffect(() => {
    const savedTheme = localStorage.getItem('voipify_theme');
    if (savedTheme === 'light') {
      setTheme('light');
      document.documentElement.classList.remove('dark');
    } else {
      setTheme('dark');
      document.documentElement.classList.add('dark');
    }

    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(console.warn);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    const savedToken = localStorage.getItem('voipify_token');
    if (!savedToken) {
      setLoadingAuth(false);
      return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    }

    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${savedToken}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Session expired');
        return res.json();
      })
      .then((data) => {
        setToken(savedToken);
        setCurrentUser(data.user);
      })
      .catch(() => {
        localStorage.removeItem('voipify_token');
      })
      .finally(() => {
        setLoadingAuth(false);
      });

    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const fetchIceServers = useCallback(async (authToken: string) => {
    try {
      const res = await fetch('/api/ice-servers', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.iceServers) iceServersRef.current = data.iceServers;
      }
    } catch {
      // Fallback STUN kept
    }
  }, []);

  const loadAllData = useCallback(async (authToken: string, query = '') => {
    const headers = { Authorization: `Bearer ${authToken}` };
    try {
      const [usersRes, contactsRes, blocksRes, convsRes, historyRes, aprRes] = await Promise.all([
        fetch(`/api/users?q=${encodeURIComponent(query)}`, { headers }),
        fetch('/api/contacts', { headers }),
        fetch('/api/blocks', { headers }),
        fetch('/api/conversations', { headers }),
        fetch('/api/calls/history', { headers }),
        fetch('/api/sam/approvals?status=pending', { headers }),
      ]);

      if (usersRes.ok) {
        const d = await usersRes.json();
        setRegisteredUsers(d.users || []);
      }
      if (contactsRes.ok) {
        const d = await contactsRes.json();
        setContacts(d.contacts || []);
      }
      if (blocksRes.ok) {
        const d = await blocksRes.json();
        setBlockedUsers(d.blocks || []);
      }
      if (convsRes.ok) {
        const d = await convsRes.json();
        setConversations(d.conversations || []);
      }
      if (historyRes.ok) {
        const d = await historyRes.json();
        setCallHistory(d.history || []);
      }
      if (aprRes.ok) {
        const d = await aprRes.json();
        setPendingSamBadge((d.approvals || []).length);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const loadConversationMessages = useCallback(
    async (authToken: string, peer: string, before: string | null = null) => {
      setLoadingMessages(true);
      try {
        const qs = new URLSearchParams({ limit: '40' });
        if (before) qs.set('before', before);
        const res = await fetch(`/api/conversations/${encodeURIComponent(peer)}/messages?${qs}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (before) {
          setChatMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const older = (data.messages || []).filter((m: ChatMessage) => !seen.has(m.id));
            return [...older, ...prev];
          });
        } else {
          setChatMessages(data.messages || []);
          // Mark read when opening thread
          fetch(`/api/conversations/${encodeURIComponent(peer)}/read`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${authToken}` },
          })
            .then(() => {
              setConversations((prev) =>
                prev.map((c) => (c.peerUsername === peer ? { ...c, unreadCount: 0 } : c))
              );
            })
            .catch(() => {});
        }
        setHasMoreMessages(Boolean(data.hasMore));
        setNextBefore(data.nextBefore || null);
      } finally {
        setLoadingMessages(false);
      }
    },
    []
  );

  const cleanupCall = useCallback(() => {
    if (webrtcClientRef.current) {
      webrtcClientRef.current.close();
      webrtcClientRef.current = null;
    }
    currentCallIdRef.current = null;
    setCallState('idle');
    callStateRef.current = 'idle';
    setActivePeer(null);
    setLocalStream(null);
    setRemoteStream(null);
    setDiagnostics(null);
    setIsMuted(false);
    setIsCameraEnabled(false);
    setHasLocalVideo(false);
    setMediaWarning(null);
  }, []);

  const endCall = useCallback(
    (reason = 'hangup') => {
      toneGenerator?.stopAll();
      toneGenerator?.playEndBeep();

      const activeId = currentCallIdRef.current;
      const state = callStateRef.current;
      if (activeId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        if (state === 'calling' || state === 'ringing') {
          wsRef.current.send(JSON.stringify({ type: 'call_cancel', callId: activeId }));
        } else {
          wsRef.current.send(JSON.stringify({ type: 'call_end', callId: activeId, reason }));
        }
      }

      cleanupCall();
      if (tokenRef.current) loadAllData(tokenRef.current, searchQuery);
    },
    [cleanupCall, loadAllData, searchQuery]
  );

  const initializeWebRTC = useCallback(
    (mediaType: CallMediaType): WebRTCClient => {
      if (webrtcClientRef.current) {
        webrtcClientRef.current.close();
      }

      const client = new WebRTCClient({
        iceServers: iceServersRef.current,
        callType: mediaType,
        onLocalStream: (stream) => {
          setLocalStream(stream);
          setHasLocalVideo(stream.getVideoTracks().length > 0);
          setIsCameraEnabled(stream.getVideoTracks().some((t) => t.enabled));
        },
        onRemoteStream: (stream) => {
          setRemoteStream(new MediaStream(stream.getTracks()));
          if (remoteAudioRef.current) {
            remoteAudioRef.current.srcObject = stream;
            remoteAudioRef.current.play().catch(() => {});
          }
        },
        onIceCandidate: (candidate) => {
          const activeId = currentCallIdRef.current;
          if (activeId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'ice_candidate',
                callId: activeId,
                candidate,
              })
            );
          }
        },
        onConnectionStateChange: (state) => {
          const callId = currentCallIdRef.current;
          if (state === 'connected') {
            setCallState((prev) => {
              const next = transitionCallState(prev, 'MEDIA_CONNECTED');
              callStateRef.current = next;
              return next;
            });
            if (callId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'call_connected', callId }));
            }
          } else if (state === 'disconnected') {
            setCallState((prev) => {
              const next = transitionCallState(prev, 'MEDIA_DISCONNECTED');
              callStateRef.current = next;
              return next;
            });
          } else if (state === 'failed') {
            notify('Media connection lost. Ending call.', 'error');
            endCall('media_failed');
          } else if (state === 'closed') {
            cleanupCall();
          }
        },
        onIceConnectionStateChange: (iceState) => {
          if (iceState === 'connected' || iceState === 'completed') {
            const callId = currentCallIdRef.current;
            setCallState((prev) => {
              if (prev === 'connecting' || prev === 'reconnecting') {
                const next = transitionCallState(prev, 'MEDIA_CONNECTED');
                callStateRef.current = next;
                if (callId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                  wsRef.current.send(JSON.stringify({ type: 'call_connected', callId }));
                }
                return next;
              }
              return prev;
            });
          }
        },
        onIceRestartOffer: (offer) => {
          const activeId = currentCallIdRef.current;
          if (activeId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            notify('Attempting to reconnect media stream...', 'info');
            wsRef.current.send(
              JSON.stringify({
                type: 'offer',
                callId: activeId,
                sdp: offer,
                iceRestart: true,
              })
            );
          }
        },
        onMediaWarning: (warning) => {
          setMediaWarning(warning);
          notify(warning, 'info');
        },
        onDiagnosticsUpdate: (diag) => {
          setDiagnostics(diag);
        },
      });

      webrtcClientRef.current = client;
      return client;
    },
    [cleanupCall, endCall, notify]
  );

  const startCall = useCallback(
    (targetUsername: string, mediaType: CallMediaType = 'audio') => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        notify('Signaling server disconnected. Reconnecting...', 'error');
        return;
      }

      const matchedUser = registeredUsers.find(
        (u) => u.username.toLowerCase() === targetUsername.toLowerCase()
      );

      setIsOutgoing(true);
      setCallType(mediaType);
      callTypeRef.current = mediaType;
      setActivePeer({
        username: targetUsername,
        displayName: matchedUser?.displayName || targetUsername,
      });
      setCallState('calling');
      callStateRef.current = 'calling';

      wsRef.current.send(
        JSON.stringify({
          type: 'call_initiate',
          targetUsername,
          callType: mediaType,
        })
      );
    },
    [notify, registeredUsers]
  );

  const handleSignalingMessage = useCallback(
    async (msg: any) => {
      switch (msg.type) {
        case 'auth_success': {
          setWsStatus('online');
          reconnectAttemptRef.current = 0;
          wsRef.current?.send(JSON.stringify({ type: 'get_online_users' }));
          wsRef.current?.send(
            JSON.stringify({ type: 'sync_messages', since: lastSyncedAtRef.current })
          );
          break;
        }

        case 'auth_error': {
          notify(msg.message || 'Signaling authentication failed.', 'error');
          break;
        }

        case 'online_users_list': {
          setOnlineUsers(new Set<string>(msg.users || []));
          if (msg.states) setUserStates(msg.states);
          break;
        }

        case 'presence': {
          setOnlineUsers((prev) => {
            const next = new Set(prev);
            if (msg.status === 'online') next.add(msg.username);
            else next.delete(msg.username);
            return next;
          });
          if (msg.status === 'offline' && msg.lastSeenAt) {
            setConversations((prev) =>
              prev.map((c) =>
                c.peerUsername === msg.username ? { ...c, peerLastSeenAt: msg.lastSeenAt } : c
              )
            );
            setRegisteredUsers((prev) =>
              prev.map((u) =>
                u.username === msg.username ? { ...u, lastSeenAt: msg.lastSeenAt } : u
              )
            );
          }
          break;
        }

        // -------- Messaging Events --------

        case 'message_ack':
        case 'message_new': {
          const message: ChatMessage = msg.message;
          if (!message) break;
          lastSyncedAtRef.current = message.createdAt;
          const myName = currentUser?.username?.toLowerCase();
          const peer =
            message.sender.toLowerCase() === myName ? message.recipient : message.sender;

          const isViewingThisChat =
            activeTabRef.current === 'chats' && activeChatPeerRef.current === peer;

          if (activeChatPeerRef.current === peer) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === message.id)) return prev;
              return [...prev, message];
            });
          }

          if (msg.type === 'message_new' && message.sender.toLowerCase() !== myName) {
            if (isViewingThisChat && document.visibilityState === 'visible') {
              wsRef.current?.send(
                JSON.stringify({ type: 'message_read', conversationId: message.conversationId })
              );
            } else if (document.hidden) {
              showLocalNotification(
                `New message from @${message.sender}`,
                message.body || 'Sent an image',
                `msg-${peer}`
              );
            }
          }

          if (tokenRef.current) {
            fetch('/api/conversations', {
              headers: { Authorization: `Bearer ${tokenRef.current}` },
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => d && setConversations(d.conversations || []))
              .catch(() => {});
          }
          break;
        }

        case 'message_delivered': {
          setChatMessages((prev) =>
            prev.map((m) =>
              m.id === msg.messageId && m.status === 'sent'
                ? { ...m, status: 'delivered', deliveredAt: msg.deliveredAt }
                : m
            )
          );
          break;
        }

        case 'message_read': {
          const readSet = new Set<string>(msg.messageIds || []);
          setChatMessages((prev) =>
            prev.map((m) =>
              readSet.has(m.id) ? { ...m, status: 'read', readAt: msg.readAt } : m
            )
          );
          break;
        }

        case 'message_error': {
          notify(msg.message || 'Message failed to send.', 'error');
          break;
        }

        case 'typing': {
          const from = msg.from;
          if (!from) break;
          setTypingUsers((prev) => ({ ...prev, [from]: Boolean(msg.isTyping) }));
          if (typingClearTimersRef.current[from]) {
            clearTimeout(typingClearTimersRef.current[from]);
          }
          if (msg.isTyping) {
            typingClearTimersRef.current[from] = setTimeout(() => {
              setTypingUsers((prev) => ({ ...prev, [from]: false }));
            }, 3500);
          }
          break;
        }

        case 'sync_messages_result': {
          if (msg.syncedAt) lastSyncedAtRef.current = msg.syncedAt;
          if (Array.isArray(msg.messages) && msg.messages.length > 0 && tokenRef.current) {
            loadAllData(tokenRef.current, searchQuery);
            if (activeChatPeerRef.current) {
              loadConversationMessages(tokenRef.current, activeChatPeerRef.current);
            }
          }
          break;
        }

        // -------- SAM Events --------

        case 'sam_approval_request': {
          setPendingSamBadge((prev) => prev + 1);
          setSamRefreshTrigger((prev) => prev + 1);
          const apr = msg.approval;
          const desc =
            apr?.action === 'send_message'
              ? `SAM wants to message @${apr.targetUsername}`
              : `SAM wants to call @${apr?.targetUsername}`;
          notify(`${desc}. Open Settings → SAM Bridge to approve or deny.`, 'info');
          if (document.hidden) {
            showLocalNotification('Voipify — SAM Approval Needed', desc, 'sam-approval');
          }
          break;
        }

        case 'sam_initiate_call': {
          notify(`Starting SAM-approved ${msg.callType} call to @${msg.targetUsername}...`, 'info');
          startCall(msg.targetUsername, msg.callType === 'video' ? 'video' : 'audio');
          break;
        }

        // -------- Call Signaling Events --------

        case 'incoming_call': {
          const incomingType: CallMediaType = msg.callType === 'video' ? 'video' : 'audio';
          toneGenerator?.startRingtone();
          currentCallIdRef.current = msg.callId;
          setIncomingCall({
            callId: msg.callId,
            callType: incomingType,
            callerUsername: msg.callerUsername,
            callerDisplayName: msg.callerDisplayName,
          });
          if (document.hidden) {
            showLocalNotification(
              `Incoming ${incomingType} call`,
              `${msg.callerDisplayName || msg.callerUsername} (@${msg.callerUsername}) is calling`,
              `call-${msg.callId}`
            );
          }
          break;
        }

        case 'call_handled_elsewhere': {
          toneGenerator?.stopAll();
          setIncomingCall((prev) => (prev?.callId === msg.callId ? null : prev));
          break;
        }

        case 'call_ringing': {
          toneGenerator?.startRingback();
          currentCallIdRef.current = msg.callId;
          setCallState('ringing');
          callStateRef.current = 'ringing';
          break;
        }

        case 'call_accepted': {
          toneGenerator?.stopAll();
          currentCallIdRef.current = msg.callId;
          const effectiveType: CallMediaType = msg.callType === 'video' ? 'video' : 'audio';
          setCallType(effectiveType);
          callTypeRef.current = effectiveType;
          // Move strictly to 'connecting' — NEVER 'connected' until WebRTC media succeeds!
          setCallState('connecting');
          callStateRef.current = 'connecting';

          try {
            const rtc = initializeWebRTC(effectiveType);
            await rtc.initializePeerConnection(effectiveType);
            const offer = await rtc.createOffer();
            wsRef.current?.send(
              JSON.stringify({ type: 'offer', callId: msg.callId, sdp: offer })
            );
          } catch (err: any) {
            notify(err.message || 'Could not acquire media stream.', 'error');
            endCall('media_failed');
          }
          break;
        }

        case 'call_started': {
          toneGenerator?.stopAll();
          currentCallIdRef.current = msg.callId;
          const effectiveType: CallMediaType = msg.callType === 'video' ? 'video' : 'audio';
          setCallType(effectiveType);
          callTypeRef.current = effectiveType;
          setCallState('connecting');
          callStateRef.current = 'connecting';
          break;
        }

        case 'call_connected': {
          setCallState((prev) => {
            const next = transitionCallState(prev, 'MEDIA_CONNECTED');
            callStateRef.current = next;
            return next;
          });
          break;
        }

        case 'offer': {
          try {
            const isRestart = Boolean(msg.iceRestart) && webrtcClientRef.current;
            const rtc = isRestart
              ? webrtcClientRef.current!
              : initializeWebRTC(callTypeRef.current);
            if (!isRestart) {
              await rtc.initializePeerConnection(callTypeRef.current);
            }
            const answer = await rtc.handleOffer(msg.sdp);
            wsRef.current?.send(
              JSON.stringify({ type: 'answer', callId: msg.callId, sdp: answer })
            );
          } catch (err: any) {
            notify(`Media error: ${err.message}`, 'error');
            endCall('media_failed');
          }
          break;
        }

        case 'answer': {
          if (webrtcClientRef.current) {
            await webrtcClientRef.current.handleAnswer(msg.sdp);
          }
          break;
        }

        case 'ice_candidate': {
          if (webrtcClientRef.current && msg.candidate) {
            await webrtcClientRef.current.addIceCandidate(msg.candidate);
          }
          break;
        }

        case 'call_rejected': {
          toneGenerator?.stopAll();
          notify(`Call was ${msg.reason || 'declined'}.`, 'info');
          cleanupCall();
          if (tokenRef.current) loadAllData(tokenRef.current, searchQuery);
          break;
        }

        case 'call_cancelled': {
          toneGenerator?.stopAll();
          setIncomingCall(null);
          cleanupCall();
          if (tokenRef.current) loadAllData(tokenRef.current, searchQuery);
          break;
        }

        case 'call_ended': {
          toneGenerator?.stopAll();
          toneGenerator?.playEndBeep();
          cleanupCall();
          if (tokenRef.current) loadAllData(tokenRef.current, searchQuery);
          break;
        }

        case 'call_error': {
          toneGenerator?.stopAll();
          notify(msg.message || 'Call failed.', 'error');
          cleanupCall();
          break;
        }
      }
    },
    [
      cleanupCall,
      currentUser?.username,
      endCall,
      initializeWebRTC,
      loadAllData,
      loadConversationMessages,
      notify,
      searchQuery,
      startCall,
    ]
  );

  useEffect(() => {
    signalingHandlerRef.current = handleSignalingMessage;
  }, [handleSignalingMessage]);

  // 2. WebSocket connection with in-band JWT auth & automatic reconnect
  useEffect(() => {
    if (!token || !currentUser) return;

    intentionalCloseRef.current = false;
    fetchIceServers(token);
    loadAllData(token);

    const connect = () => {
      if (intentionalCloseRef.current) return;
      setWsStatus('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // Send JWT in-band over WS rather than URL query string to avoid leaking in HTTP logs
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token: tokenRef.current || token }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          signalingHandlerRef.current(msg);
        } catch (err) {
          console.error('Signaling parse error:', err);
        }
      };

      ws.onclose = () => {
        setWsStatus('offline');
        if (!intentionalCloseRef.current) {
          const delay = Math.min(15000, 1000 * Math.pow(2, reconnectAttemptRef.current));
          reconnectAttemptRef.current += 1;
          reconnectTimerRef.current = setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      intentionalCloseRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [token, currentUser?.username, fetchIceServers, loadAllData]);

  // User Actions
  const acceptCall = (audioOnly = false) => {
    if (!incomingCall || !wsRef.current) return;
    toneGenerator?.stopAll();

    const effectiveType: CallMediaType = audioOnly ? 'audio' : incomingCall.callType;
    currentCallIdRef.current = incomingCall.callId;
    setCallType(effectiveType);
    callTypeRef.current = effectiveType;
    setIsOutgoing(false);
    setActivePeer({
      username: incomingCall.callerUsername,
      displayName: incomingCall.callerDisplayName,
    });
    setCallState('connecting');
    callStateRef.current = 'connecting';

    wsRef.current.send(
      JSON.stringify({
        type: 'call_accept',
        callId: incomingCall.callId,
        audioOnly,
      })
    );
    setIncomingCall(null);
  };

  const rejectCall = () => {
    if (!incomingCall || !wsRef.current) return;
    toneGenerator?.stopAll();
    wsRef.current.send(
      JSON.stringify({ type: 'call_reject', callId: incomingCall.callId, reason: 'declined' })
    );
    setIncomingCall(null);
  };

  const handleSendMessage = async (
    to: string,
    body: string,
    attachment?: { name: string; dataUrl: string } | null
  ) => {
    const clientMsgId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'message_send',
          to,
          body,
          clientMsgId,
          attachment: attachment || undefined,
        })
      );
      return;
    }

    // HTTP fallback when WebSocket is temporarily reconnecting
    if (!token) return;
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(to)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ body, clientMsgId, attachment }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send');
      setChatMessages((prev) =>
        prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
      );
      loadAllData(token, searchQuery);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleTypingChange = (to: string, isTyping: boolean) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'typing', to, isTyping }));
    }
  };

  const handleSelectPeer = (peer: string | null) => {
    setActiveChatPeer(peer);
    if (peer && token) {
      loadConversationMessages(token, peer);
    } else {
      setChatMessages([]);
    }
  };

  const handleOpenChatFromContacts = (username: string) => {
    setActiveTab('chats');
    setActiveChatPeer(username);
    if (token) {
      // Ensure peer appears in conversations list even before first message
      const userObj = registeredUsers.find((u) => u.username === username);
      setConversations((prev) => {
        if (prev.some((c) => c.peerUsername === username)) return prev;
        return [
          {
            id: `temp_${username}`,
            peerUsername: username,
            peerDisplayName: userObj?.displayName || username,
            peerAvatarUrl: userObj?.avatarUrl || null,
            peerLastSeenAt: userObj?.lastSeenAt || null,
            createdAt: new Date().toISOString(),
            unreadCount: 0,
            isBlocked: Boolean(userObj?.isBlocked),
          },
          ...prev,
        ];
      });
      loadConversationMessages(token, username);
    }
  };

  const handleToggleContact = async (username: string, isContact: boolean) => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    try {
      const res = isContact
        ? await fetch(`/api/contacts?username=${encodeURIComponent(username)}`, {
            method: 'DELETE',
            headers,
          })
        : await fetch('/api/contacts', {
            method: 'POST',
            headers,
            body: JSON.stringify({ username }),
          });
      if (!res.ok) throw new Error('Could not update contact');
      loadAllData(token, searchQuery);
      notify(isContact ? `Removed @${username} from contacts.` : `Added @${username} to contacts.`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleToggleBlock = async (username: string, isBlocked: boolean) => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    try {
      const res = isBlocked
        ? await fetch(`/api/blocks?username=${encodeURIComponent(username)}`, {
            method: 'DELETE',
            headers,
          })
        : await fetch('/api/blocks', {
            method: 'POST',
            headers,
            body: JSON.stringify({ username }),
          });
      if (!res.ok) throw new Error('Could not update block status');
      loadAllData(token, searchQuery);
      notify(isBlocked ? `Unblocked @${username}.` : `Blocked @${username}.`, 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleLogout = () => {
    intentionalCloseRef.current = true;
    localStorage.removeItem('voipify_token');
    if (wsRef.current) wsRef.current.close();
    cleanupCall();
    setToken(null);
    setCurrentUser(null);
  };

  const handleInstallClick = () => {
    if (installPrompt) {
      installPrompt.prompt();
      installPrompt.userChoice.then(() => setInstallPrompt(null));
    }
  };

  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  const callingDisabled = isCallActive(callState);

  if (loadingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
        <div className="flex flex-col items-center gap-3">
          <PhoneCall className="h-8 w-8 text-emerald-500 animate-bounce" />
          <span className="text-sm font-medium">Starting Voipify...</span>
        </div>
      </div>
    );
  }

  if (!token || !currentUser) {
    return (
      <AuthScreen
        onAuthSuccess={(t, user) => {
          setToken(t);
          setCurrentUser(user);
        }}
      />
    );
  }

  const navItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeColor?: string;
  }> = [
    {
      id: 'chats',
      label: 'Chats',
      icon: <MessageSquare className="h-5 w-5" />,
      badge: totalUnread,
      badgeColor: 'bg-emerald-500 text-slate-950',
    },
    {
      id: 'calls',
      label: 'Calls',
      icon: <Clock className="h-5 w-5" />,
    },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: <Users className="h-5 w-5" />,
      badge: onlineUsers.size > 1 ? onlineUsers.size - 1 : 0,
      badgeColor: 'bg-sky-500 text-white',
    },
    {
      id: 'phone',
      label: 'Dialer',
      icon: <Phone className="h-5 w-5" />,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="h-5 w-5" />,
      badge: pendingSamBadge,
      badgeColor: 'bg-amber-400 text-slate-950',
    },
  ];

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {/* Desktop Left Navigation Rail */}
      <aside className="hidden md:flex flex-col items-center justify-between w-20 shrink-0 py-4 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80">
        <div className="flex flex-col items-center gap-5 w-full">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-500">
            <PhoneCall className="h-5 w-5" />
          </div>

          <nav className="flex flex-col items-center gap-2 w-full px-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  className={`relative w-full flex flex-col items-center gap-1 py-2.5 rounded-2xl transition-colors ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.icon}
                  <span className="text-[10px]">{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span
                      className={`absolute top-1.5 right-2.5 min-w-4 h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${item.badgeColor}`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            onClick={toggleTheme}
            title="Toggle theme"
            aria-label="Toggle theme"
            className="h-9 w-9 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <UserAvatar
            displayName={currentUser.displayName}
            username={currentUser.username}
            avatarUrl={currentUser.avatarUrl}
            online={wsStatus === 'online'}
            showPresence
            size="sm"
          />
          <button
            onClick={handleLogout}
            title="Sign out"
            aria-label="Sign out"
            className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex flex-1 flex-col min-w-0 h-full">
        {/* Top Bar (compact on desktop, full on mobile) */}
        <header className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 backdrop-blur flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="md:hidden flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-500 shrink-0">
              <PhoneCall className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-sm tracking-tight text-slate-900 dark:text-white">
                  Voipify
                </h1>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    wsStatus === 'online'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : wsStatus === 'connecting'
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-rose-500/15 text-rose-500'
                  }`}
                >
                  {wsStatus === 'online' ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                  {wsStatus === 'online' ? 'Connected' : wsStatus === 'connecting' ? 'Connecting' : 'Offline'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                @{currentUser.username}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {pendingSamBadge > 0 && (
              <button
                onClick={() => setActiveTab('settings')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-xs font-semibold"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>{pendingSamBadge} SAM</span>
              </button>
            )}
            {installPrompt && (
              <button
                onClick={handleInstallClick}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Install</span>
              </button>
            )}
            <button
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="md:hidden h-8 w-8 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              onClick={handleLogout}
              aria-label="Sign out"
              className="md:hidden h-8 w-8 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-rose-500"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 min-h-0 overflow-hidden pb-16 md:pb-0">
          {activeTab === 'chats' && (
            <ChatsTab
              currentUsername={currentUser.username}
              conversations={conversations}
              activePeer={activeChatPeer}
              messages={chatMessages}
              hasMoreMessages={hasMoreMessages}
              loadingMessages={loadingMessages}
              onlineUsers={onlineUsers}
              userStates={userStates}
              typingUsers={typingUsers}
              onSelectPeer={handleSelectPeer}
              onLoadOlder={() => {
                if (token && activeChatPeer && nextBefore) {
                  loadConversationMessages(token, activeChatPeer, nextBefore);
                }
              }}
              onSendMessage={handleSendMessage}
              onTypingChange={handleTypingChange}
              onStartCall={startCall}
              isCallingDisabled={callingDisabled}
              onNotify={notify}
            />
          )}

          {activeTab === 'calls' && (
            <CallHistoryTab
              currentUsername={currentUser.username}
              history={callHistory}
              onCallUser={startCall}
              isCallingDisabled={callingDisabled}
            />
          )}

          {activeTab === 'contacts' && (
            <DirectoryTab
              users={registeredUsers}
              contacts={contacts}
              onlineUsers={onlineUsers}
              userStates={userStates}
              searchQuery={searchQuery}
              onSearchChange={(q) => {
                setSearchQuery(q);
                if (token) loadAllData(token, q);
              }}
              onStartCall={startCall}
              onOpenChat={handleOpenChatFromContacts}
              onToggleContact={handleToggleContact}
              onToggleBlock={handleToggleBlock}
              isCallingDisabled={callingDisabled}
            />
          )}

          {activeTab === 'phone' && (
            <div className="h-full overflow-y-auto p-4 max-w-md mx-auto w-full">
              <PhoneDialerApp onSwitchToAppCall={() => setActiveTab('contacts')} />
            </div>
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              token={token}
              currentUser={currentUser}
              theme={theme}
              onToggleTheme={toggleTheme}
              onProfileUpdated={(u) => setCurrentUser(u)}
              onSessionRotated={(newToken) => setToken(newToken)}
              onUnblockUser={(u) => handleToggleBlock(u, true)}
              blockedUsers={blockedUsers}
              onNotify={notify}
              pendingApprovalTrigger={samRefreshTrigger}
            />
          )}
        </main>

        {/* Mobile Bottom Nav */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 flex items-center justify-around py-1.5 safe-pb z-30">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center gap-0.5 py-1 px-3 rounded-xl transition-colors ${
                  active
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="text-[10px]">{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span
                    className={`absolute top-0 right-1 min-w-4 h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${item.badgeColor}`}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Toast Notifications */}
      <div className="fixed top-14 right-3 left-3 md:left-auto md:w-96 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl shadow-lg border text-xs font-medium backdrop-blur ${
              t.tone === 'error'
                ? 'bg-rose-950/90 border-rose-500/50 text-rose-100'
                : t.tone === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-100'
                : 'bg-slate-900/95 border-slate-700 text-slate-100'
            }`}
          >
            <span>{t.message}</span>
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Dismiss notification"
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Incoming Call Modal */}
      {incomingCall && (
        <IncomingCallModal
          callerUsername={incomingCall.callerUsername}
          callerDisplayName={incomingCall.callerDisplayName}
          callType={incomingCall.callType}
          onAccept={acceptCall}
          onReject={rejectCall}
        />
      )}

      {/* Active Call Modal */}
      {callingDisabled && activePeer && (
        <ActiveCallModal
          peerUsername={activePeer.username}
          peerDisplayName={activePeer.displayName}
          isOutgoing={isOutgoing}
          callType={callType}
          callState={callState}
          localStream={localStream}
          remoteStream={remoteStream}
          diagnostics={diagnostics}
          isMuted={isMuted}
          isCameraEnabled={isCameraEnabled}
          hasLocalVideo={hasLocalVideo}
          mediaWarning={mediaWarning}
          onToggleMute={() => {
            if (webrtcClientRef.current) setIsMuted(webrtcClientRef.current.toggleMute());
          }}
          onToggleCamera={() => {
            if (webrtcClientRef.current) setIsCameraEnabled(webrtcClientRef.current.toggleCamera());
          }}
          onSwitchCamera={() => {
            webrtcClientRef.current?.switchCamera();
          }}
          onEndCall={() => endCall('hangup')}
        />
      )}
    </div>
  );
}
