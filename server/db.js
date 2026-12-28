const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PostgresAdapter, canonicalPair, makeConversationId } = require('./pgAdapter');

const DATA_DIR = process.env.VOIPIFY_DATA_DIR
  ? path.resolve(process.env.VOIPIFY_DATA_DIR)
  : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'calling_db.json');

let pgAdapter = globalThis.__voipifyPgAdapter || null;
const databaseUrl = process.env.DATABASE_URL;

if (!pgAdapter && databaseUrl && typeof databaseUrl === 'string' && databaseUrl.trim().length > 0) {
  try {
    pgAdapter = new PostgresAdapter(databaseUrl.trim());
    globalThis.__voipifyPgAdapter = pgAdapter;
    console.log('[DB] Configured hosted PostgreSQL adapter via DATABASE_URL');
  } catch (err) {
    console.error('[DB] Failed to initialize PostgresAdapter:', err.message);
  }
} else if (!pgAdapter && !globalThis.__voipifyDbLoggedLocal) {
  globalThis.__voipifyDbLoggedLocal = true;
  console.log(`[DB] No DATABASE_URL provided. Using local file persistence (${DB_FILE})`);
}

function emptyDB() {
  return {
    users: {},
    callHistory: [],
    contacts: [],
    blocks: [],
    conversations: {},
    messages: [],
    samTokens: [],
    samApprovals: [],
    samAuditLogs: [],
  };
}

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(data);
      return { ...emptyDB(), ...parsed };
    }
  } catch (err) {
    console.error('Error reading database file:', err);
  }
  return emptyDB();
}

function saveDB(db) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = `${DB_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tempFile, DB_FILE);
  } catch (err) {
    console.error('Error saving database:', err);
  }
}

const dbStore = {
  isPostgres() {
    return pgAdapter !== null;
  },

  getPostgresAdapter() {
    return pgAdapter;
  },

  canonicalPair,
  makeConversationId,

  async checkHealth() {
    if (pgAdapter) {
      const pgHealth = await pgAdapter.checkHealth();
      return {
        type: 'postgres',
        connected: pgHealth.connected,
        latencyMs: pgHealth.latencyMs,
        error: pgHealth.error,
        persistent: true,
      };
    }
    return {
      type: 'local-json',
      connected: true,
      persistent: false,
      filePath: DB_FILE,
      warning:
        'Local JSON storage is not persistent on cloud platforms like Render free tier. Set DATABASE_URL to use hosted PostgreSQL.',
    };
  },

  // ---------------- Users & Profiles ----------------

  getUser(username) {
    if (pgAdapter) return pgAdapter.getUser(username);
    if (!username) return null;
    const db = loadDB();
    const u = db.users[username.toLowerCase().trim()];
    if (!u) return null;
    return {
      avatarUrl: null,
      bio: '',
      lastSeenAt: null,
      tokenVersion: 1,
      ...u,
    };
  },

  getUserById(id) {
    if (pgAdapter) return pgAdapter.getUserById(id);
    if (!id) return null;
    const db = loadDB();
    for (const u of Object.values(db.users)) {
      if (u.id === id) {
        return {
          avatarUrl: null,
          bio: '',
          lastSeenAt: null,
          tokenVersion: 1,
          ...u,
        };
      }
    }
    return null;
  },

  createUser(user) {
    if (pgAdapter) return pgAdapter.createUser(user);
    const db = loadDB();
    const key = user.username.toLowerCase().trim();
    if (db.users[key]) {
      throw new Error('Username already exists');
    }
    const newUser = {
      id: 'usr_' + crypto.randomBytes(6).toString('hex'),
      username: key,
      displayName: (user.displayName || user.username).trim().slice(0, 64),
      passwordHash: user.passwordHash,
      avatarUrl: user.avatarUrl || null,
      bio: (user.bio || '').trim().slice(0, 200),
      lastSeenAt: null,
      tokenVersion: 1,
      createdAt: new Date().toISOString(),
    };
    db.users[key] = newUser;
    saveDB(db);
    return newUser;
  },

  updateUserProfile(username, updates) {
    if (pgAdapter) return pgAdapter.updateUserProfile(username, updates);
    const db = loadDB();
    const key = username.toLowerCase().trim();
    const existing = db.users[key];
    if (!existing) return null;
    if (updates.displayName !== undefined) {
      existing.displayName = String(updates.displayName).trim().slice(0, 64);
    }
    if (updates.bio !== undefined) {
      existing.bio = String(updates.bio || '').trim().slice(0, 200);
    }
    if (updates.avatarUrl !== undefined) {
      existing.avatarUrl = updates.avatarUrl || null;
    }
    db.users[key] = existing;
    saveDB(db);
    const { passwordHash, ...safe } = existing;
    void passwordHash;
    return { avatarUrl: null, bio: '', lastSeenAt: null, tokenVersion: 1, ...safe };
  },

  updateLastSeen(username, isoTimestamp = new Date().toISOString()) {
    if (pgAdapter) return pgAdapter.updateLastSeen(username, isoTimestamp);
    if (!username) return null;
    const db = loadDB();
    const key = username.toLowerCase().trim();
    if (db.users[key]) {
      db.users[key].lastSeenAt = isoTimestamp;
      saveDB(db);
    }
    return isoTimestamp;
  },

  incrementTokenVersion(username) {
    if (pgAdapter) return pgAdapter.incrementTokenVersion(username);
    const db = loadDB();
    const key = username.toLowerCase().trim();
    if (!db.users[key]) return 1;
    db.users[key].tokenVersion = (db.users[key].tokenVersion || 1) + 1;
    saveDB(db);
    return db.users[key].tokenVersion;
  },

  searchUsers(query, excludeUsername) {
    if (pgAdapter) return pgAdapter.searchUsers(query, excludeUsername);
    const db = loadDB();
    const q = (query || '').toLowerCase().trim();
    const exclude = (excludeUsername || '').toLowerCase().trim();
    const results = [];

    for (const [key, user] of Object.entries(db.users)) {
      if (exclude && key === exclude) continue;
      if (
        !q ||
        key.includes(q) ||
        (user.displayName && user.displayName.toLowerCase().includes(q))
      ) {
        results.push({
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl || null,
          bio: user.bio || '',
          lastSeenAt: user.lastSeenAt || null,
        });
      }
    }
    return results.slice(0, 30);
  },

  // ---------------- Contacts & Blocks ----------------

  getContacts(ownerUsername) {
    if (pgAdapter) return pgAdapter.getContacts(ownerUsername);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    return db.contacts
      .filter((c) => c.ownerUsername === owner && db.users[c.contactUsername])
      .map((c) => {
        const u = db.users[c.contactUsername];
        return {
          username: u.username,
          nickname: c.nickname || null,
          addedAt: c.createdAt,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl || null,
          bio: u.bio || '',
          lastSeenAt: u.lastSeenAt || null,
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  },

  addContact(ownerUsername, contactUsername, nickname = null) {
    if (pgAdapter) return pgAdapter.addContact(ownerUsername, contactUsername, nickname);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const contact = contactUsername.toLowerCase().trim();
    const existing = db.contacts.find(
      (c) => c.ownerUsername === owner && c.contactUsername === contact
    );
    if (existing) {
      if (nickname !== null) existing.nickname = String(nickname).trim().slice(0, 64);
    } else {
      db.contacts.push({
        ownerUsername: owner,
        contactUsername: contact,
        nickname: nickname ? String(nickname).trim().slice(0, 64) : null,
        createdAt: new Date().toISOString(),
      });
    }
    saveDB(db);
    return { ownerUsername: owner, contactUsername: contact, nickname };
  },

  removeContact(ownerUsername, contactUsername) {
    if (pgAdapter) return pgAdapter.removeContact(ownerUsername, contactUsername);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const contact = contactUsername.toLowerCase().trim();
    db.contacts = db.contacts.filter(
      (c) => !(c.ownerUsername === owner && c.contactUsername === contact)
    );
    saveDB(db);
    return true;
  },

  getBlocks(blockerUsername) {
    if (pgAdapter) return pgAdapter.getBlocks(blockerUsername);
    const db = loadDB();
    const blocker = blockerUsername.toLowerCase().trim();
    return db.blocks
      .filter((b) => b.blockerUsername === blocker)
      .map((b) => {
        const u = db.users[b.blockedUsername];
        return {
          username: b.blockedUsername,
          blockedAt: b.createdAt,
          displayName: u?.displayName || b.blockedUsername,
          avatarUrl: u?.avatarUrl || null,
        };
      });
  },

  blockUser(blockerUsername, blockedUsername) {
    if (pgAdapter) return pgAdapter.blockUser(blockerUsername, blockedUsername);
    const db = loadDB();
    const blocker = blockerUsername.toLowerCase().trim();
    const blocked = blockedUsername.toLowerCase().trim();
    const exists = db.blocks.some(
      (b) => b.blockerUsername === blocker && b.blockedUsername === blocked
    );
    if (!exists) {
      db.blocks.push({
        blockerUsername: blocker,
        blockedUsername: blocked,
        createdAt: new Date().toISOString(),
      });
      saveDB(db);
    }
    return { blockerUsername: blocker, blockedUsername: blocked };
  },

  unblockUser(blockerUsername, blockedUsername) {
    if (pgAdapter) return pgAdapter.unblockUser(blockerUsername, blockedUsername);
    const db = loadDB();
    const blocker = blockerUsername.toLowerCase().trim();
    const blocked = blockedUsername.toLowerCase().trim();
    db.blocks = db.blocks.filter(
      (b) => !(b.blockerUsername === blocker && b.blockedUsername === blocked)
    );
    saveDB(db);
    return true;
  },

  isBlockedEitherWay(userA, userB) {
    if (pgAdapter) return pgAdapter.isBlockedEitherWay(userA, userB);
    const db = loadDB();
    const a = String(userA || '').toLowerCase().trim();
    const b = String(userB || '').toLowerCase().trim();
    return db.blocks.some(
      (entry) =>
        (entry.blockerUsername === a && entry.blockedUsername === b) ||
        (entry.blockerUsername === b && entry.blockedUsername === a)
    );
  },

  // ---------------- Conversations & Messaging ----------------

  getOrCreateConversation(userA, userB) {
    if (pgAdapter) return pgAdapter.getOrCreateConversation(userA, userB);
    const db = loadDB();
    const [u1, u2] = canonicalPair(userA, userB);
    const id = makeConversationId(u1, u2);
    if (!db.conversations[id]) {
      db.conversations[id] = {
        id,
        userA: u1,
        userB: u2,
        lastMessageAt: null,
        lastMessagePreview: null,
        createdAt: new Date().toISOString(),
      };
      saveDB(db);
    }
    return db.conversations[id];
  },

  getConversations(username) {
    if (pgAdapter) return pgAdapter.getConversations(username);
    const db = loadDB();
    const u = username.toLowerCase().trim();
    return Object.values(db.conversations)
      .filter((c) => c.userA === u || c.userB === u)
      .map((c) => {
        const peerUsername = c.userA === u ? c.userB : c.userA;
        const peer = db.users[peerUsername];
        const unreadCount = db.messages.filter(
          (m) => m.conversationId === c.id && m.recipient === u && m.status !== 'read'
        ).length;
        const isBlocked = db.blocks.some(
          (b) => b.blockerUsername === u && b.blockedUsername === peerUsername
        );
        return {
          id: c.id,
          peerUsername,
          peerDisplayName: peer?.displayName || peerUsername,
          peerAvatarUrl: peer?.avatarUrl || null,
          peerLastSeenAt: peer?.lastSeenAt || null,
          lastMessageAt: c.lastMessageAt,
          lastMessagePreview: c.lastMessagePreview,
          createdAt: c.createdAt,
          unreadCount,
          isBlocked,
        };
      })
      .sort((a, b) => {
        const ta = new Date(a.lastMessageAt || a.createdAt).getTime();
        const tb = new Date(b.lastMessageAt || b.createdAt).getTime();
        return tb - ta;
      });
  },

  addMessage(msg) {
    if (pgAdapter) return pgAdapter.addMessage(msg);
    const db = loadDB();
    const sender = msg.sender.toLowerCase().trim();
    const recipient = msg.recipient.toLowerCase().trim();
    const [u1, u2] = canonicalPair(sender, recipient);
    const convId = makeConversationId(u1, u2);

    if (msg.clientMsgId) {
      const existing = db.messages.find(
        (m) => m.sender === sender && m.clientMsgId === msg.clientMsgId
      );
      if (existing) {
        return { message: existing, duplicate: true };
      }
    }

    const createdAt = msg.createdAt || new Date().toISOString();
    if (!db.conversations[convId]) {
      db.conversations[convId] = {
        id: convId,
        userA: u1,
        userB: u2,
        lastMessageAt: createdAt,
        lastMessagePreview: '',
        createdAt,
      };
    }

    const message = {
      id: msg.id || 'msg_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex'),
      conversationId: convId,
      sender,
      recipient,
      body: String(msg.body || ''),
      messageType: msg.messageType || 'text',
      attachment: msg.attachment || null,
      status: msg.status || 'sent',
      deliveredAt: msg.deliveredAt || null,
      readAt: msg.readAt || null,
      clientMsgId: msg.clientMsgId || null,
      createdAt,
    };

    const preview =
      message.messageType === 'image'
        ? message.body
          ? `📷 ${message.body.slice(0, 60)}`
          : '📷 Photo'
        : message.body.slice(0, 80);

    db.messages.push(message);
    // Bound local JSON growth
    if (db.messages.length > 5000) {
      db.messages = db.messages.slice(-5000);
    }
    db.conversations[convId].lastMessageAt = createdAt;
    db.conversations[convId].lastMessagePreview = preview;
    saveDB(db);
    return { message, duplicate: false };
  },

  getMessages(conversationId, { before = null, limit = 50 } = {}) {
    if (pgAdapter) return pgAdapter.getMessages(conversationId, { before, limit });
    const db = loadDB();
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const beforeMs = before ? new Date(before).getTime() : null;

    const matching = db.messages
      .filter((m) => {
        if (m.conversationId !== conversationId) return false;
        if (beforeMs && !Number.isNaN(beforeMs)) {
          return new Date(m.createdAt).getTime() < beforeMs;
        }
        return true;
      })
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const startIdx = Math.max(0, matching.length - safeLimit);
    const slice = matching.slice(startIdx);
    const hasMore = startIdx > 0;
    return {
      messages: slice,
      hasMore,
      nextBefore: hasMore && slice[0] ? slice[0].createdAt : null,
    };
  },

  getMessagesSince(username, sinceIso = null) {
    if (pgAdapter) return pgAdapter.getMessagesSince(username, sinceIso);
    const db = loadDB();
    const u = username.toLowerCase().trim();
    const sinceMs = sinceIso ? new Date(sinceIso).getTime() : null;
    return db.messages
      .filter((m) => {
        if (m.sender !== u && m.recipient !== u) return false;
        if (sinceMs && !Number.isNaN(sinceMs)) {
          return new Date(m.createdAt).getTime() > sinceMs;
        }
        return true;
      })
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-200);
  },

  markMessageDelivered(messageId, recipientUsername) {
    if (pgAdapter) return pgAdapter.markMessageDelivered(messageId, recipientUsername);
    const db = loadDB();
    const r = recipientUsername.toLowerCase().trim();
    const msg = db.messages.find((m) => m.id === messageId && m.recipient === r);
    if (!msg || msg.status !== 'sent') return null;
    msg.status = 'delivered';
    msg.deliveredAt = msg.deliveredAt || new Date().toISOString();
    saveDB(db);
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      sender: msg.sender,
      recipient: msg.recipient,
      status: msg.status,
      deliveredAt: msg.deliveredAt,
    };
  },

  markConversationRead(conversationId, recipientUsername) {
    if (pgAdapter) return pgAdapter.markConversationRead(conversationId, recipientUsername);
    const db = loadDB();
    const r = recipientUsername.toLowerCase().trim();
    const now = new Date().toISOString();
    const messageIds = [];
    const senders = new Set();

    for (const msg of db.messages) {
      if (msg.conversationId === conversationId && msg.recipient === r && msg.status !== 'read') {
        msg.status = 'read';
        msg.deliveredAt = msg.deliveredAt || now;
        msg.readAt = msg.readAt || now;
        messageIds.push(msg.id);
        senders.add(msg.sender);
      }
    }
    if (messageIds.length > 0) saveDB(db);
    return { conversationId, readAt: now, messageIds, senders: [...senders] };
  },

  getUnreadCount(username) {
    if (pgAdapter) return pgAdapter.getUnreadCount(username);
    const db = loadDB();
    const u = username.toLowerCase().trim();
    return db.messages.filter((m) => m.recipient === u && m.status !== 'read').length;
  },

  // ---------------- App-to-App Call Records ----------------

  addCallRecord(record) {
    if (pgAdapter) return pgAdapter.addCallRecord(record);
    const db = loadDB();
    const newRecord = {
      ...record,
      id: record.id || 'call_' + crypto.randomBytes(6).toString('hex'),
      callType: record.callType === 'video' ? 'video' : 'audio',
      endReason: record.endReason || null,
      startedAt: record.startedAt || new Date().toISOString(),
      durationSeconds: record.durationSeconds || 0,
    };
    db.callHistory.unshift(newRecord);
    if (db.callHistory.length > 500) {
      db.callHistory = db.callHistory.slice(0, 500);
    }
    saveDB(db);
    return newRecord;
  },

  updateCallRecord(id, updates) {
    if (pgAdapter) return pgAdapter.updateCallRecord(id, updates);
    const db = loadDB();
    const idx = db.callHistory.findIndex((c) => c.id === id);
    if (idx !== -1) {
      db.callHistory[idx] = { ...db.callHistory[idx], ...updates };
      saveDB(db);
      return db.callHistory[idx];
    }
    return null;
  },

  getCallHistory(username) {
    if (pgAdapter) return pgAdapter.getCallHistory(username);
    const db = loadDB();
    const u = (username || '').toLowerCase().trim();
    return db.callHistory
      .filter((c) => c.caller.toLowerCase() === u || c.callee.toLowerCase() === u)
      .map((c) => ({ callType: 'audio', endReason: null, ...c }));
  },

  // ---------------- SAM Tokens, Approvals & Audit ----------------

  createSamToken({ ownerUsername, name, tokenHash, scopes }) {
    if (pgAdapter) return pgAdapter.createSamToken({ ownerUsername, name, tokenHash, scopes });
    const db = loadDB();
    const record = {
      id: 'stk_' + crypto.randomBytes(8).toString('hex'),
      ownerUsername: ownerUsername.toLowerCase().trim(),
      name: name.trim().slice(0, 64),
      tokenHash,
      scopes,
      revokedAt: null,
      lastUsedAt: null,
      createdAt: new Date().toISOString(),
    };
    db.samTokens.unshift(record);
    saveDB(db);
    const { tokenHash: _omit, ...safe } = record;
    void _omit;
    return safe;
  },

  listSamTokens(ownerUsername) {
    if (pgAdapter) return pgAdapter.listSamTokens(ownerUsername);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    return db.samTokens
      .filter((t) => t.ownerUsername === owner)
      .map(({ tokenHash: _omit, ...safe }) => {
        void _omit;
        return safe;
      });
  },

  findSamTokenByHash(tokenHash) {
    if (pgAdapter) return pgAdapter.findSamTokenByHash(tokenHash);
    const db = loadDB();
    return db.samTokens.find((t) => t.tokenHash === tokenHash) || null;
  },

  touchSamToken(id) {
    if (pgAdapter) return pgAdapter.touchSamToken(id);
    const db = loadDB();
    const token = db.samTokens.find((t) => t.id === id);
    if (token) {
      token.lastUsedAt = new Date().toISOString();
      saveDB(db);
    }
  },

  revokeSamToken(ownerUsername, id) {
    if (pgAdapter) return pgAdapter.revokeSamToken(ownerUsername, id);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const token = db.samTokens.find(
      (t) => t.id === id && t.ownerUsername === owner && !t.revokedAt
    );
    if (!token) return null;
    token.revokedAt = new Date().toISOString();
    saveDB(db);
    return { id: token.id, revokedAt: token.revokedAt };
  },

  createSamApproval({
    ownerUsername,
    tokenId,
    action,
    targetUsername,
    payload,
    ttlSeconds = 300,
  }) {
    if (pgAdapter) {
      return pgAdapter.createSamApproval({
        ownerUsername,
        tokenId,
        action,
        targetUsername,
        payload,
        ttlSeconds,
      });
    }
    const db = loadDB();
    const createdAt = new Date().toISOString();
    const record = {
      id: 'apr_' + crypto.randomBytes(8).toString('hex'),
      ownerUsername: ownerUsername.toLowerCase().trim(),
      tokenId: tokenId || null,
      action,
      targetUsername: targetUsername.toLowerCase().trim(),
      payload: payload || {},
      status: 'pending',
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      resolvedAt: null,
      createdAt,
    };
    db.samApprovals.unshift(record);
    if (db.samApprovals.length > 500) db.samApprovals = db.samApprovals.slice(0, 500);
    saveDB(db);
    return record;
  },

  getSamApproval(id) {
    if (pgAdapter) return pgAdapter.getSamApproval(id);
    const db = loadDB();
    return db.samApprovals.find((a) => a.id === id) || null;
  },

  listSamApprovals(ownerUsername, status = null) {
    if (pgAdapter) return pgAdapter.listSamApprovals(ownerUsername, status);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    return db.samApprovals
      .filter((a) => a.ownerUsername === owner && (!status || a.status === status))
      .slice(0, 50);
  },

  resolveSamApproval(ownerUsername, id, decision) {
    if (pgAdapter) return pgAdapter.resolveSamApproval(ownerUsername, id, decision);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const rec = db.samApprovals.find((a) => a.id === id && a.ownerUsername === owner);
    if (!rec || rec.status !== 'pending') return null;
    if (new Date(rec.expiresAt).getTime() <= Date.now()) {
      rec.status = 'expired';
      saveDB(db);
      return null;
    }
    rec.status = decision === 'approved' ? 'approved' : 'denied';
    rec.resolvedAt = new Date().toISOString();
    saveDB(db);
    return rec;
  },

  consumeSamApproval(id, ownerUsername, action, targetUsername, expectedPayload) {
    if (pgAdapter) {
      return pgAdapter.consumeSamApproval(id, ownerUsername, action, targetUsername, expectedPayload);
    }
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const target = targetUsername.toLowerCase().trim();
    const rec = db.samApprovals.find((a) => a.id === id && a.ownerUsername === owner);
    if (!rec) return null;
    if (rec.status !== 'approved') return null;
    if (new Date(rec.expiresAt).getTime() <= Date.now()) {
      rec.status = 'expired';
      saveDB(db);
      return null;
    }
    if (
      rec.action !== action ||
      rec.targetUsername !== target ||
      JSON.stringify(rec.payload || {}) !== JSON.stringify(expectedPayload || {})
    ) {
      return null;
    }
    rec.status = 'consumed';
    saveDB(db);
    return rec;
  },

  addSamAuditLog({ ownerUsername, tokenId, action, target, status, detail, ip }) {
    if (pgAdapter) {
      return pgAdapter.addSamAuditLog({ ownerUsername, tokenId, action, target, status, detail, ip });
    }
    const db = loadDB();
    const entry = {
      id: 'aud_' + crypto.randomBytes(6).toString('hex'),
      ownerUsername: ownerUsername.toLowerCase().trim(),
      tokenId: tokenId || null,
      action,
      target: target || null,
      status,
      detail: detail || null,
      ip: ip || null,
      createdAt: new Date().toISOString(),
    };
    db.samAuditLogs.unshift(entry);
    if (db.samAuditLogs.length > 1000) {
      db.samAuditLogs = db.samAuditLogs.slice(0, 1000);
    }
    saveDB(db);
    return entry;
  },

  listSamAuditLogs(ownerUsername, limit = 50) {
    if (pgAdapter) return pgAdapter.listSamAuditLogs(ownerUsername, limit);
    const db = loadDB();
    const owner = ownerUsername.toLowerCase().trim();
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return db.samAuditLogs.filter((l) => l.ownerUsername === owner).slice(0, safeLimit);
  },
};

module.exports = { dbStore };
