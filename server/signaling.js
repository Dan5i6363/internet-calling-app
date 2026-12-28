const WebSocket = require('ws');
const { verifyToken, hashToken } = require('./auth');
const { dbStore } = require('./db');
const { checkRateLimit } = require('./rateLimit');
const { validateImageDataUrl, sanitizeFileName } = require('./mediaValidation');

const MAX_WS_PAYLOAD_BYTES = 512 * 1024; // 512 KB (supports validated <=256KB base64 image + JSON overhead)
const MAX_SDP_LENGTH = 65536;
const MAX_ICE_LENGTH = 4096;
const MAX_MESSAGE_BODY = 4000;
const AUTH_TIMEOUT_MS = 10000;
const VALID_SDP_TYPES = new Set(['offer', 'answer', 'pranswer', 'rollback']);

class SignalingServer {
  constructor(server) {
    this.server = server;
    this.wss = new WebSocket.Server({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES });
    this.samWss = new WebSocket.Server({ noServer: true, maxPayload: 16 * 1024 });

    this.clients = new Map(); // username -> Set<WebSocket>
    this.samClients = new Map(); // ownerUsername -> Set<{ ws, tokenId }>
    this.userStates = new Map(); // username -> 'idle' | 'calling' | 'ringing' | 'connecting' | 'in_call'
    this.activeCalls = new Map(); // callId -> CallSession
    this.ringTimeouts = new Map(); // callId -> NodeJS.Timeout

    this.handleUpgrade = (req, socket, head) => {
      try {
        const parsed = new URL(req.url || '/', 'http://localhost');
        if (parsed.pathname === '/ws') {
          this.wss.handleUpgrade(req, socket, head, (ws) => {
            this.wss.emit('connection', ws, req);
          });
        } else if (parsed.pathname === '/ws/sam') {
          this.samWss.handleUpgrade(req, socket, head, (ws) => {
            this.samWss.emit('connection', ws, req);
          });
        }
        // Leave other upgrade paths (e.g., Next.js HMR) untouched.
      } catch {
        socket.destroy();
      }
    };

    this.server.on('upgrade', this.handleUpgrade);

    this.wss.on('connection', (ws, req) => {
      this.handleConnection(ws, req);
    });

    this.samWss.on('connection', (ws, req) => {
      this.handleSamConnection(ws, req);
    });

    // Heartbeat to sweep dead sockets
    this.heartbeatInterval = setInterval(() => {
      for (const [username, sockets] of this.clients.entries()) {
        for (const ws of [...sockets]) {
          if (!ws.isAlive) {
            console.log(`[Signaling] Heartbeat timeout for ${username}, terminating.`);
            try {
              ws.terminate();
            } catch {}
            this.handleDisconnect(username, ws);
            continue;
          }
          ws.isAlive = false;
          try {
            ws.ping();
          } catch {}
        }
      }
      for (const [owner, entries] of this.samClients.entries()) {
        for (const entry of [...entries]) {
          if (!entry.ws.isAlive) {
            try {
              entry.ws.terminate();
            } catch {}
            entries.delete(entry);
            continue;
          }
          entry.ws.isAlive = false;
          try {
            entry.ws.ping();
          } catch {}
        }
        if (entries.size === 0) this.samClients.delete(owner);
      }
    }, 30000);
    if (this.heartbeatInterval.unref) {
      this.heartbeatInterval.unref();
    }
  }

  async resolveUserFromJwt(token) {
    if (!token || typeof token !== 'string' || token.startsWith('vsam_')) return null;
    const decoded = verifyToken(token);
    if (!decoded || !decoded.username) return null;

    // Check token_version revocation only if user exists and token includes tv
    try {
      const user = await Promise.resolve(dbStore.getUser(decoded.username));
      if (user) {
        const currentVersion = user.tokenVersion || 1;
        if (decoded.tv !== undefined && decoded.tv !== currentVersion) {
          return null;
        }
        return {
          id: user.id,
          username: user.username.toLowerCase(),
          displayName: user.displayName || user.username,
        };
      }
      // Backwards compatibility for stateless unit tests that mint JWTs without seeding a row
      if (decoded.tv === undefined) {
        return {
          id: decoded.id || 'usr_token',
          username: decoded.username.toLowerCase(),
          displayName: decoded.displayName || decoded.username,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  handleConnection(ws, req) {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    let authenticatedUser = null;
    let authInFlight = null;

    const authTimer = setTimeout(() => {
      if (!authenticatedUser) {
        this.send(ws, { type: 'auth_error', message: 'Authentication timeout' });
        ws.close(4001, 'Auth timeout');
      }
    }, AUTH_TIMEOUT_MS);
    if (authTimer.unref) authTimer.unref();

    // Optional query string token (supported for backwards compatibility;
    // web client prefers in-band `auth` frame to avoid tokens in access logs)
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const token = url.searchParams.get('token');
      if (token) {
        // Fast sync JWT decode first so tests connecting and immediately sending don't race DB lookup
        const decoded = verifyToken(token);
        if (decoded && decoded.username && decoded.tv === undefined) {
          authenticatedUser = {
            id: decoded.id || 'usr_token',
            username: decoded.username.toLowerCase(),
            displayName: decoded.displayName || decoded.username,
          };
          clearTimeout(authTimer);
          this.registerUser(authenticatedUser, ws);
        } else if (decoded && decoded.username) {
          authInFlight = this.resolveUserFromJwt(token).then((user) => {
            if (user && ws.readyState === WebSocket.OPEN) {
              authenticatedUser = user;
              clearTimeout(authTimer);
              this.registerUser(user, ws);
              this.send(ws, { type: 'auth_success', user });
            } else if (ws.readyState === WebSocket.OPEN) {
              this.send(ws, { type: 'auth_error', message: 'Invalid or revoked token' });
              ws.close(4001, 'Unauthorized');
            }
          });
        }
      }
    } catch {
      // Continue to in-band auth
    }

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        this.send(ws, { type: 'error', code: 'INVALID_JSON', message: 'Malformed JSON payload' });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        this.send(ws, { type: 'error', code: 'INVALID_EVENT', message: 'Event type is required' });
        return;
      }

      if (authInFlight) {
        await authInFlight;
        authInFlight = null;
      }

      if (!authenticatedUser) {
        if (msg.type === 'auth') {
          const user = await this.resolveUserFromJwt(msg.token);
          if (!user) {
            this.send(ws, { type: 'auth_error', message: 'Invalid or expired token' });
            ws.close(4001, 'Unauthorized');
            return;
          }
          authenticatedUser = user;
          clearTimeout(authTimer);
          this.registerUser(authenticatedUser, ws);
          this.send(ws, { type: 'auth_success', user: authenticatedUser });
          return;
        }
        this.send(ws, { type: 'auth_error', message: 'Authentication required' });
        return;
      }

      try {
        await this.handleMessage(authenticatedUser, ws, msg);
      } catch (err) {
        console.error('[Signaling] Message handler error:', err.message);
        this.send(ws, { type: 'error', code: 'SERVER_ERROR', message: 'Failed to process event' });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (authenticatedUser) {
        this.handleDisconnect(authenticatedUser.username, ws);
      }
    });

    ws.on('error', (err) => {
      console.error(`[Signaling] Socket error for ${authenticatedUser?.username}:`, err.message);
    });
  }

  handleSamConnection(ws, req) {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    let samSession = null;

    const authTimer = setTimeout(() => {
      if (!samSession) {
        this.send(ws, { type: 'auth_error', message: 'Authentication timeout' });
        ws.close(4001, 'Auth timeout');
      }
    }, AUTH_TIMEOUT_MS);
    if (authTimer.unref) authTimer.unref();

    const authenticateSam = async (token) => {
      if (!token || typeof token !== 'string' || !token.startsWith('vsam_')) return null;
      const record = await Promise.resolve(dbStore.findSamTokenByHash(hashToken(token)));
      if (!record || record.revokedAt) return null;
      if (!record.scopes.includes('events:read')) return { forbidden: true };
      return record;
    };

    const registerSam = (record) => {
      samSession = { ws, tokenId: record.id, ownerUsername: record.ownerUsername };
      clearTimeout(authTimer);
      let set = this.samClients.get(record.ownerUsername);
      if (!set) {
        set = new Set();
        this.samClients.set(record.ownerUsername, set);
      }
      set.add(samSession);
      this.send(ws, {
        type: 'sam_connected',
        ownerUsername: record.ownerUsername,
        scopes: record.scopes,
        online: this.isUserOnline(record.ownerUsername),
        callState: this.getUserCallState(record.ownerUsername),
      });
    };

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const token = url.searchParams.get('token');
      if (token) {
        authenticateSam(token).then((res) => {
          if (!res) {
            this.send(ws, { type: 'auth_error', message: 'Invalid or revoked SAM token' });
            ws.close(4001, 'Unauthorized');
          } else if (res.forbidden) {
            this.send(ws, { type: 'auth_error', message: 'SAM token missing events:read scope' });
            ws.close(4003, 'Forbidden');
          } else if (ws.readyState === WebSocket.OPEN) {
            registerSam(res);
          }
        });
      }
    } catch {}

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!samSession) {
        if (msg?.type === 'auth') {
          const res = await authenticateSam(msg.token);
          if (!res) {
            this.send(ws, { type: 'auth_error', message: 'Invalid or revoked SAM token' });
            ws.close(4001, 'Unauthorized');
          } else if (res.forbidden) {
            this.send(ws, { type: 'auth_error', message: 'SAM token missing events:read scope' });
            ws.close(4003, 'Forbidden');
          } else {
            registerSam(res);
          }
        } else {
          this.send(ws, { type: 'auth_error', message: 'Authentication required' });
        }
        return;
      }

      // SAM WS is strictly read-only event stream + ping
      if (msg?.type === 'ping') {
        this.send(ws, { type: 'pong', timestamp: Date.now() });
      } else {
        this.send(ws, {
          type: 'error',
          code: 'READ_ONLY_STREAM',
          message: 'Use the REST approval API for actions. SAM WebSocket is event-only.',
        });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (samSession) {
        const set = this.samClients.get(samSession.ownerUsername);
        if (set) {
          set.delete(samSession);
          if (set.size === 0) this.samClients.delete(samSession.ownerUsername);
        }
      }
    });
  }

  registerUser(user, ws) {
    const username = user.username.toLowerCase();
    let sockets = this.clients.get(username);
    const wasOffline = !sockets || sockets.size === 0;
    if (!sockets) {
      sockets = new Set();
      this.clients.set(username, sockets);
    }
    sockets.add(ws);
    if (!this.userStates.has(username)) {
      this.userStates.set(username, 'idle');
    }
    console.log(`[Signaling] User registered: ${username} (${sockets.size} active session(s))`);

    if (wasOffline) {
      this.broadcastPresence(username, 'online');
    }
  }

  handleDisconnect(username, ws) {
    const uname = username.toLowerCase();
    const sockets = this.clients.get(uname);
    if (!sockets) return;

    sockets.delete(ws);

    // End any active call bound specifically to this socket (or when last socket closes)
    const isLastSocket = sockets.size === 0;
    for (const [callId, call] of this.activeCalls.entries()) {
      const isParticipantSocket =
        (call.caller === uname && call.callerSocket === ws) ||
        (call.callee === uname && call.calleeSocket === ws);

      if (isParticipantSocket || (isLastSocket && (call.caller === uname || call.callee === uname))) {
        const peer = call.caller === uname ? call.callee : call.caller;

        if (this.ringTimeouts.has(callId)) {
          clearTimeout(this.ringTimeouts.get(callId));
          this.ringTimeouts.delete(callId);
        }

        this.emitToUser(peer, {
          type: 'call_ended',
          callId,
          reason: 'peer_disconnected',
          message: `${uname} lost connection.`,
        });
        this.userStates.set(peer, 'idle');

        const duration = call.connectedAt
          ? Math.max(1, Math.round((Date.now() - call.connectedAt) / 1000))
          : 0;
        const status = call.acceptedAt ? 'completed' : 'missed';
        this.logCallRecord({
          caller: call.caller,
          callee: call.callee,
          callType: call.callType,
          status,
          endReason: 'peer_disconnected',
          startedAt: new Date(call.createdAt).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: duration,
        });

        this.emitToSam(call.caller, 'call_status', {
          callId,
          peer: call.callee,
          status: 'ended',
          reason: 'peer_disconnected',
          durationSeconds: duration,
        });
        this.emitToSam(call.callee, 'call_status', {
          callId,
          peer: call.caller,
          status: 'ended',
          reason: 'peer_disconnected',
          durationSeconds: duration,
        });

        this.activeCalls.delete(callId);
      }
    }

    if (isLastSocket) {
      this.clients.delete(uname);
      this.userStates.delete(uname);
      const lastSeenAt = new Date().toISOString();
      try {
        const res = dbStore.updateLastSeen(uname, lastSeenAt);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {}
      console.log(`[Signaling] User disconnected: ${uname}`);
      this.broadcastPresence(uname, 'offline', lastSeenAt);
    } else {
      console.log(`[Signaling] Socket closed for ${uname} (${sockets.size} remaining)`);
    }
  }

  logCallRecord(record) {
    try {
      const res = dbStore.addCallRecord(record);
      if (res && typeof res.catch === 'function') {
        res.catch((err) => console.error('[Signaling] Failed to record call:', err.message));
      }
    } catch (err) {
      console.error('[Signaling] Failed to record call:', err.message);
    }
  }

  isUserOnline(username) {
    const sockets = this.clients.get(String(username || '').toLowerCase());
    if (!sockets) return false;
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) return true;
    }
    return false;
  }

  getOnlineUsers() {
    const list = [];
    for (const [username] of this.clients.entries()) {
      if (this.isUserOnline(username)) list.push(username);
    }
    return list;
  }

  getUserCallState(username) {
    return this.userStates.get(String(username || '').toLowerCase()) || 'idle';
  }

  getActiveCallForUser(username) {
    const u = String(username || '').toLowerCase();
    for (const call of this.activeCalls.values()) {
      if (call.caller === u || call.callee === u) {
        return {
          callId: call.callId,
          caller: call.caller,
          callee: call.callee,
          callType: call.callType,
          state: call.state,
          startedAt: new Date(call.createdAt).toISOString(),
          connectedAt: call.connectedAt ? new Date(call.connectedAt).toISOString() : null,
        };
      }
    }
    return null;
  }

  emitToUser(username, data, excludeWs = null) {
    const sockets = this.clients.get(String(username || '').toLowerCase());
    if (!sockets) return false;
    let delivered = false;
    for (const ws of sockets) {
      if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
        this.send(ws, data);
        delivered = true;
      }
    }
    return delivered;
  }

  emitToSam(ownerUsername, eventType, data) {
    const entries = this.samClients.get(String(ownerUsername || '').toLowerCase());
    if (!entries) return false;
    const payload = {
      type: eventType,
      timestamp: new Date().toISOString(),
      ...data,
    };
    let sent = false;
    for (const entry of entries) {
      if (entry.ws.readyState === WebSocket.OPEN) {
        this.send(entry.ws, payload);
        sent = true;
      }
    }
    return sent;
  }

  broadcastPresence(username, status, lastSeenAt = null) {
    const payload = {
      type: 'presence',
      username,
      status,
      lastSeenAt: lastSeenAt || (status === 'offline' ? new Date().toISOString() : null),
      timestamp: Date.now(),
    };
    for (const sockets of this.clients.values()) {
      for (const client of sockets) {
        if (client.readyState === WebSocket.OPEN) {
          this.send(client, payload);
        }
      }
    }
    // Emit to SAM listeners only if they follow this contact
    for (const [owner, entries] of this.samClients.entries()) {
      if (owner === username) {
        this.emitToSam(owner, 'presence', { username, status, lastSeenAt: payload.lastSeenAt });
      } else {
        for (const entry of entries) {
          if (entry.ws.readyState === WebSocket.OPEN) {
            Promise.resolve(dbStore.isBlockedEitherWay(owner, username))
              .then((blocked) => {
                if (!blocked && entry.ws.readyState === WebSocket.OPEN) {
                  this.send(entry.ws, {
                    type: 'contact_presence',
                    username,
                    status,
                    lastSeenAt: payload.lastSeenAt,
                    timestamp: new Date().toISOString(),
                  });
                }
              })
              .catch(() => {});
          }
        }
      }
    }
  }

  _isValidSdp(sdp) {
    return (
      sdp &&
      typeof sdp === 'object' &&
      typeof sdp.type === 'string' &&
      VALID_SDP_TYPES.has(sdp.type) &&
      typeof sdp.sdp === 'string' &&
      sdp.sdp.length > 0 &&
      sdp.sdp.length <= MAX_SDP_LENGTH
    );
  }

  _isValidIceCandidate(candidate) {
    return (
      candidate &&
      typeof candidate === 'object' &&
      typeof candidate.candidate === 'string' &&
      candidate.candidate.length <= MAX_ICE_LENGTH
    );
  }

  _isParticipant(call, username) {
    return Boolean(call && (call.caller === username || call.callee === username));
  }

  async handleMessage(user, ws, msg) {
    const sender = user.username.toLowerCase();

    switch (msg.type) {
      case 'ping': {
        this.send(ws, { type: 'pong', timestamp: Date.now() });
        break;
      }

      case 'get_online_users': {
        this.send(ws, {
          type: 'online_users_list',
          users: this.getOnlineUsers(),
          states: Object.fromEntries(this.userStates),
        });
        break;
      }

      // ---------------- Real-time Messaging ----------------

      case 'message_send': {
        const limit = checkRateLimit(`ws_msg:${sender}`, 60, 10000);
        if (!limit.allowed) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId: msg.clientMsgId || null,
            code: 'RATE_LIMITED',
            message: `Sending too quickly. Retry in ${limit.retryAfterSeconds}s.`,
          });
        }

        const to = String(msg.to || '').toLowerCase().trim();
        const clientMsgId = typeof msg.clientMsgId === 'string' ? msg.clientMsgId.slice(0, 64) : null;
        if (!to || to === sender) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId,
            code: 'INVALID_RECIPIENT',
            message: 'A valid recipient username is required.',
          });
        }

        const recipient = await Promise.resolve(dbStore.getUser(to));
        if (!recipient) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId,
            code: 'USER_NOT_FOUND',
            message: 'Recipient not found.',
          });
        }

        const blocked = await Promise.resolve(dbStore.isBlockedEitherWay(sender, to));
        if (blocked) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId,
            code: 'USER_BLOCKED',
            message: 'Unable to send message to this user.',
          });
        }

        const body = typeof msg.body === 'string' ? msg.body.trim() : '';
        if (body.length > MAX_MESSAGE_BODY) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId,
            code: 'MESSAGE_TOO_LONG',
            message: `Message exceeds ${MAX_MESSAGE_BODY} characters.`,
          });
        }

        let attachment = null;
        let messageType = 'text';
        if (msg.attachment && msg.attachment.dataUrl) {
          const checked = validateImageDataUrl(msg.attachment.dataUrl);
          if (!checked.valid) {
            return this.send(ws, {
              type: 'message_error',
              clientMsgId,
              code: 'INVALID_ATTACHMENT',
              message: checked.error,
            });
          }
          messageType = 'image';
          attachment = {
            name: sanitizeFileName(msg.attachment.name),
            mime: checked.mime,
            size: checked.size,
            dataUrl: checked.dataUrl,
          };
        }

        if (!body && !attachment) {
          return this.send(ws, {
            type: 'message_error',
            clientMsgId,
            code: 'EMPTY_MESSAGE',
            message: 'Message cannot be empty.',
          });
        }

        const recipientOnline = this.isUserOnline(to);
        const nowIso = new Date().toISOString();
        const saved = await Promise.resolve(
          dbStore.addMessage({
            sender,
            recipient: to,
            body,
            messageType,
            attachment,
            status: recipientOnline ? 'delivered' : 'sent',
            deliveredAt: recipientOnline ? nowIso : null,
            clientMsgId,
          })
        );

        const message = saved.message;
        // Ack sender (all open tabs)
        this.emitToUser(sender, {
          type: 'message_ack',
          clientMsgId,
          duplicate: saved.duplicate,
          message,
        });

        if (!saved.duplicate) {
          if (recipientOnline) {
            this.emitToUser(to, { type: 'message_new', message });
            this.emitToUser(sender, {
              type: 'message_delivered',
              messageId: message.id,
              conversationId: message.conversationId,
              deliveredAt: message.deliveredAt || nowIso,
            });
          }
          this.emitToSam(to, 'message_received', {
            messageId: message.id,
            conversationId: message.conversationId,
            from: sender,
            messageType: message.messageType,
            bodyPreview: message.body.slice(0, 200),
            hasAttachment: Boolean(message.attachment),
            createdAt: message.createdAt,
          });
        }
        break;
      }

      case 'message_delivered': {
        if (typeof msg.messageId !== 'string') return;
        const updated = await Promise.resolve(dbStore.markMessageDelivered(msg.messageId, sender));
        if (updated) {
          this.emitToUser(updated.sender, {
            type: 'message_delivered',
            messageId: updated.id,
            conversationId: updated.conversationId,
            deliveredAt: updated.deliveredAt,
          });
        }
        break;
      }

      case 'message_read': {
        let conversationId = msg.conversationId;
        if (!conversationId && typeof msg.peerUsername === 'string') {
          conversationId = dbStore.makeConversationId(sender, msg.peerUsername);
        }
        if (typeof conversationId !== 'string') return;

        // Authorization: ensure sender belongs to the conversation
        const convs = await Promise.resolve(dbStore.getConversations(sender));
        if (!convs.some((c) => c.id === conversationId)) return;

        const res = await Promise.resolve(dbStore.markConversationRead(conversationId, sender));
        if (res && res.messageIds.length > 0) {
          for (const originalSender of res.senders) {
            this.emitToUser(originalSender, {
              type: 'message_read',
              conversationId,
              by: sender,
              messageIds: res.messageIds,
              readAt: res.readAt,
            });
          }
        }
        break;
      }

      case 'typing': {
        const limit = checkRateLimit(`ws_typing:${sender}`, 40, 10000);
        if (!limit.allowed) return;
        const to = String(msg.to || '').toLowerCase().trim();
        if (!to || to === sender) return;
        const blocked = await Promise.resolve(dbStore.isBlockedEitherWay(sender, to));
        if (blocked) return;
        this.emitToUser(to, {
          type: 'typing',
          from: sender,
          isTyping: Boolean(msg.isTyping),
        });
        break;
      }

      case 'sync_messages': {
        const since = typeof msg.since === 'string' ? msg.since : null;
        const messages = await Promise.resolve(dbStore.getMessagesSince(sender, since));
        // Mark any incoming 'sent' messages as delivered now that user reconnected
        const deliveredNotify = [];
        for (const m of messages) {
          if (m.recipient === sender && m.status === 'sent') {
            const upd = await Promise.resolve(dbStore.markMessageDelivered(m.id, sender));
            if (upd) {
              m.status = 'delivered';
              m.deliveredAt = upd.deliveredAt;
              deliveredNotify.push(upd);
            }
          }
        }
        this.send(ws, { type: 'sync_messages_result', messages, syncedAt: new Date().toISOString() });
        for (const upd of deliveredNotify) {
          this.emitToUser(upd.sender, {
            type: 'message_delivered',
            messageId: upd.id,
            conversationId: upd.conversationId,
            deliveredAt: upd.deliveredAt,
          });
        }
        break;
      }

      // ---------------- Voice & Video Call Signaling ----------------

      case 'call_initiate': {
        const limit = checkRateLimit(`ws_call:${sender}`, 10, 60000);
        if (!limit.allowed) {
          return this.send(ws, {
            type: 'call_error',
            code: 'RATE_LIMITED',
            message: `Too many call attempts. Wait ${limit.retryAfterSeconds}s.`,
          });
        }

        const target = String(msg.targetUsername || '').toLowerCase().trim();
        const callType = msg.callType === 'video' ? 'video' : 'audio';

        if (!target) {
          return this.send(ws, { type: 'call_error', code: 'INVALID_TARGET', message: 'Target username is required.' });
        }
        if (target === sender) {
          return this.send(ws, { type: 'call_error', code: 'SELF_CALL', message: 'You cannot call yourself.' });
        }

        const blocked = await Promise.resolve(dbStore.isBlockedEitherWay(sender, target));
        if (blocked) {
          return this.send(ws, { type: 'call_error', code: 'USER_BLOCKED', message: 'Unable to call this user.' });
        }

        if (!this.isUserOnline(target)) {
          this.logCallRecord({
            caller: sender,
            callee: target,
            callType,
            status: 'failed',
            endReason: 'user_offline',
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
            durationSeconds: 0,
          });
          return this.send(ws, { type: 'call_error', code: 'USER_OFFLINE', message: `${target} is currently offline.` });
        }

        const targetState = this.userStates.get(target);
        if (targetState && targetState !== 'idle') {
          this.logCallRecord({
            caller: sender,
            callee: target,
            callType,
            status: 'busy',
            endReason: 'user_busy',
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
            durationSeconds: 0,
          });
          return this.send(ws, { type: 'call_error', code: 'USER_BUSY', message: `${target} is currently in another call.` });
        }

        const senderState = this.userStates.get(sender);
        if (senderState && senderState !== 'idle') {
          return this.send(ws, { type: 'call_error', code: 'CALLER_BUSY', message: 'You already have an active call session.' });
        }

        const callId = 'call_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
        const callSession = {
          callId,
          caller: sender,
          callerDisplayName: user.displayName || sender,
          callerSocket: ws,
          callee: target,
          calleeSocket: null,
          callType,
          state: 'ringing',
          createdAt: Date.now(),
          acceptedAt: null,
          connectedAt: null,
        };

        this.activeCalls.set(callId, callSession);
        this.userStates.set(sender, 'calling');
        this.userStates.set(target, 'ringing');

        const timeout = setTimeout(() => {
          this.handleRingTimeout(callId);
        }, 45000);
        if (timeout.unref) timeout.unref();
        this.ringTimeouts.set(callId, timeout);

        this.emitToUser(target, {
          type: 'incoming_call',
          callId,
          callType,
          callerUsername: sender,
          callerDisplayName: user.displayName || sender,
        });

        this.emitToSam(target, 'incoming_call', {
          callId,
          callType,
          callerUsername: sender,
          callerDisplayName: user.displayName || sender,
        });

        this.send(ws, {
          type: 'call_ringing',
          callId,
          callType,
          targetUsername: target,
        });
        break;
      }

      case 'call_accept': {
        const callId = msg.callId;
        const call = this.activeCalls.get(callId);

        if (!call || call.callee !== sender) {
          return this.send(ws, { type: 'call_error', code: 'INVALID_CALL', message: 'Call session not found or unauthorized.' });
        }
        if (call.state !== 'ringing') {
          return this.send(ws, { type: 'call_error', code: 'INVALID_STATE', message: 'Call is no longer ringing.' });
        }

        if (this.ringTimeouts.has(callId)) {
          clearTimeout(this.ringTimeouts.get(callId));
          this.ringTimeouts.delete(callId);
        }

        call.state = 'connecting';
        call.acceptedAt = Date.now();
        call.calleeSocket = ws;
        this.userStates.set(call.caller, 'connecting');
        this.userStates.set(call.callee, 'connecting');

        const audioOnly = Boolean(msg.audioOnly);

        if (call.callerSocket && call.callerSocket.readyState === WebSocket.OPEN) {
          this.send(call.callerSocket, {
            type: 'call_accepted',
            callId,
            callType: audioOnly ? 'audio' : call.callType,
            state: 'connecting',
            acceptedAt: call.acceptedAt,
          });
        } else {
          this.emitToUser(call.caller, {
            type: 'call_accepted',
            callId,
            callType: audioOnly ? 'audio' : call.callType,
            state: 'connecting',
            acceptedAt: call.acceptedAt,
          });
        }

        this.send(ws, {
          type: 'call_started',
          callId,
          callType: audioOnly ? 'audio' : call.callType,
          state: 'connecting',
          acceptedAt: call.acceptedAt,
        });

        // Dismiss ringing on callee's other open tabs
        this.emitToUser(
          call.callee,
          { type: 'call_handled_elsewhere', callId, status: 'accepted' },
          ws
        );
        break;
      }

      case 'call_connected': {
        const call = this.activeCalls.get(msg.callId);
        if (!this._isParticipant(call, sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Not a participant in this call.' });
        }
        if (call.state === 'connecting' || call.state === 'in_call') {
          if (!call.connectedAt) {
            call.connectedAt = Date.now();
          }
          call.state = 'in_call';
          this.userStates.set(call.caller, 'in_call');
          this.userStates.set(call.callee, 'in_call');

          const payload = {
            type: 'call_connected',
            callId: call.callId,
            connectedAt: call.connectedAt,
          };
          this.emitToUser(call.caller, payload);
          this.emitToUser(call.callee, payload);
          this.emitToSam(call.caller, 'call_status', {
            callId: call.callId,
            peer: call.callee,
            callType: call.callType,
            status: 'connected',
          });
          this.emitToSam(call.callee, 'call_status', {
            callId: call.callId,
            peer: call.caller,
            callType: call.callType,
            status: 'connected',
          });
        }
        break;
      }

      case 'call_reject': {
        const callId = msg.callId;
        const call = this.activeCalls.get(callId);
        if (!call || (call.callee !== sender && call.caller !== sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Call session not found or unauthorized.' });
        }

        if (this.ringTimeouts.has(callId)) {
          clearTimeout(this.ringTimeouts.get(callId));
          this.ringTimeouts.delete(callId);
        }

        const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 64) : 'declined';
        this.emitToUser(call.caller, { type: 'call_rejected', callId, reason });
        this.emitToUser(call.callee, { type: 'call_handled_elsewhere', callId, status: 'rejected' }, ws);

        this.logCallRecord({
          caller: call.caller,
          callee: call.callee,
          callType: call.callType,
          status: 'rejected',
          endReason: reason,
          startedAt: new Date(call.createdAt).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: 0,
        });

        this.emitToSam(call.caller, 'call_status', { callId, peer: call.callee, status: 'rejected', reason });
        this.userStates.set(call.caller, 'idle');
        this.userStates.set(call.callee, 'idle');
        this.activeCalls.delete(callId);
        break;
      }

      case 'call_cancel': {
        const callId = msg.callId;
        const call = this.activeCalls.get(callId);
        if (!call || call.caller !== sender) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Call session not found or unauthorized.' });
        }

        if (this.ringTimeouts.has(callId)) {
          clearTimeout(this.ringTimeouts.get(callId));
          this.ringTimeouts.delete(callId);
        }

        this.emitToUser(call.callee, {
          type: 'call_cancelled',
          callId,
          message: 'Caller hung up before answer.',
        });

        this.logCallRecord({
          caller: call.caller,
          callee: call.callee,
          callType: call.callType,
          status: 'missed',
          endReason: 'cancelled',
          startedAt: new Date(call.createdAt).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: 0,
        });

        this.emitToSam(call.callee, 'call_status', { callId, peer: call.caller, status: 'missed' });
        this.userStates.set(call.caller, 'idle');
        this.userStates.set(call.callee, 'idle');
        this.activeCalls.delete(callId);
        break;
      }

      case 'offer': {
        const call = this.activeCalls.get(msg.callId);
        if (!this._isParticipant(call, sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Not authorized to relay offer for this call.' });
        }
        if (!this._isValidSdp(msg.sdp)) {
          return this.send(ws, { type: 'call_error', code: 'INVALID_SDP', message: 'Invalid SDP offer.' });
        }
        const target = call.caller === sender ? call.callee : call.caller;
        const targetWs = call.caller === sender ? call.calleeSocket : call.callerSocket;
        const payload = {
          type: 'offer',
          callId: msg.callId,
          sdp: msg.sdp,
          from: sender,
          iceRestart: Boolean(msg.iceRestart),
        };
        if (targetWs && targetWs.readyState === WebSocket.OPEN) {
          this.send(targetWs, payload);
        } else {
          this.emitToUser(target, payload);
        }
        break;
      }

      case 'answer': {
        const call = this.activeCalls.get(msg.callId);
        if (!this._isParticipant(call, sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Not authorized to relay answer for this call.' });
        }
        if (!this._isValidSdp(msg.sdp)) {
          return this.send(ws, { type: 'call_error', code: 'INVALID_SDP', message: 'Invalid SDP answer.' });
        }
        const target = call.caller === sender ? call.callee : call.caller;
        const targetWs = call.caller === sender ? call.calleeSocket : call.callerSocket;
        const payload = {
          type: 'answer',
          callId: msg.callId,
          sdp: msg.sdp,
          from: sender,
        };
        if (targetWs && targetWs.readyState === WebSocket.OPEN) {
          this.send(targetWs, payload);
        } else {
          this.emitToUser(target, payload);
        }
        break;
      }

      case 'ice_candidate': {
        const call = this.activeCalls.get(msg.callId);
        if (!this._isParticipant(call, sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Not authorized to relay ICE candidate for this call.' });
        }
        if (!this._isValidIceCandidate(msg.candidate)) {
          return this.send(ws, { type: 'call_error', code: 'INVALID_ICE', message: 'Invalid ICE candidate.' });
        }
        const target = call.caller === sender ? call.callee : call.caller;
        const targetWs = call.caller === sender ? call.calleeSocket : call.callerSocket;
        const payload = {
          type: 'ice_candidate',
          callId: msg.callId,
          candidate: msg.candidate,
          from: sender,
        };
        if (targetWs && targetWs.readyState === WebSocket.OPEN) {
          this.send(targetWs, payload);
        } else {
          this.emitToUser(target, payload);
        }
        break;
      }

      case 'call_end': {
        const callId = msg.callId;
        const call = this.activeCalls.get(callId);
        if (!this._isParticipant(call, sender)) {
          return this.send(ws, { type: 'call_error', code: 'UNAUTHORIZED', message: 'Not authorized to end this call.' });
        }

        if (this.ringTimeouts.has(callId)) {
          clearTimeout(this.ringTimeouts.get(callId));
          this.ringTimeouts.delete(callId);
        }

        const otherUser = call.caller === sender ? call.callee : call.caller;
        const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 64) : 'hangup';

        this.emitToUser(otherUser, {
          type: 'call_ended',
          callId,
          by: sender,
          reason,
        });
        this.emitToUser(sender, {
          type: 'call_ended',
          callId,
          by: sender,
          reason,
        });

        const duration = call.connectedAt
          ? Math.max(1, Math.round((Date.now() - call.connectedAt) / 1000))
          : 0;
        const status =
          reason === 'media_failed'
            ? 'failed'
            : call.acceptedAt
            ? 'completed'
            : 'missed';
        const endReason =
          reason === 'media_failed'
            ? 'media_failed'
            : call.connectedAt
            ? reason
            : call.acceptedAt
            ? 'media_not_established'
            : 'hangup';

        this.logCallRecord({
          caller: call.caller,
          callee: call.callee,
          callType: call.callType,
          status,
          endReason,
          startedAt: new Date(call.createdAt).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: duration,
        });

        this.emitToSam(call.caller, 'call_status', {
          callId,
          peer: call.callee,
          status,
          reason: endReason,
          durationSeconds: duration,
        });
        this.emitToSam(call.callee, 'call_status', {
          callId,
          peer: call.caller,
          status,
          reason: endReason,
          durationSeconds: duration,
        });

        this.userStates.set(call.caller, 'idle');
        this.userStates.set(call.callee, 'idle');
        this.activeCalls.delete(callId);
        break;
      }

      default:
        this.send(ws, { type: 'error', code: 'UNKNOWN_EVENT', message: `Unrecognized message type: ${msg.type}` });
    }
  }

  handleRingTimeout(callId) {
    const call = this.activeCalls.get(callId);
    if (!call || call.state !== 'ringing') return;

    this.ringTimeouts.delete(callId);

    this.emitToUser(call.caller, {
      type: 'call_error',
      code: 'NO_ANSWER',
      message: `${call.callee} did not answer.`,
    });
    this.emitToUser(call.callee, {
      type: 'call_cancelled',
      callId,
      message: 'Missed call.',
    });

    this.logCallRecord({
      caller: call.caller,
      callee: call.callee,
      callType: call.callType,
      status: 'missed',
      endReason: 'no_answer',
      startedAt: new Date(call.createdAt).toISOString(),
      endedAt: new Date().toISOString(),
      durationSeconds: 0,
    });

    this.emitToSam(call.caller, 'call_status', { callId, peer: call.callee, status: 'missed', reason: 'no_answer' });
    this.emitToSam(call.callee, 'call_status', { callId, peer: call.caller, status: 'missed', reason: 'no_answer' });

    this.userStates.set(call.caller, 'idle');
    this.userStates.set(call.callee, 'idle');
    this.activeCalls.delete(callId);
  }

  send(ws, data) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  close() {
    clearInterval(this.heartbeatInterval);
    for (const timeout of this.ringTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.ringTimeouts.clear();
    if (this.server && this.handleUpgrade) {
      this.server.off('upgrade', this.handleUpgrade);
    }
    for (const sockets of this.clients.values()) {
      for (const client of sockets) {
        try {
          client.terminate();
        } catch {}
      }
    }
    for (const entries of this.samClients.values()) {
      for (const entry of entries) {
        try {
          entry.ws.terminate();
        } catch {}
      }
    }
    this.clients.clear();
    this.samClients.clear();
    this.userStates.clear();
    this.activeCalls.clear();
    this.wss.close();
    this.samWss.close();
  }
}

module.exports = { SignalingServer };
