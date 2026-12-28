const crypto = require('crypto');
const { Pool } = require('pg');

function canonicalPair(a, b) {
  const x = String(a || '').toLowerCase().trim();
  const y = String(b || '').toLowerCase().trim();
  return x < y ? [x, y] : [y, x];
}

function makeConversationId(a, b) {
  const [u1, u2] = canonicalPair(a, b);
  return 'conv_' + crypto.createHash('sha256').update(`${u1}:${u2}`).digest('hex').slice(0, 20);
}

class PostgresAdapter {
  constructor(connectionString) {
    this.connectionString = connectionString;
    const isLocalhost =
      connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

    this.pool = new Pool({
      connectionString,
      ssl: isLocalhost ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });

    this.pool.on('error', (err) => {
      console.error('[PostgresPool] Unexpected idle client error:', err.message);
    });

    this.initialized = false;
    this.initPromise = null;
  }

  async initSchema() {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`
          CREATE TABLE IF NOT EXISTS users (
            id VARCHAR(64) PRIMARY KEY,
            username VARCHAR(32) UNIQUE NOT NULL,
            display_name VARCHAR(64) NOT NULL,
            password_hash VARCHAR(128) NOT NULL,
            avatar_url TEXT,
            bio TEXT DEFAULT '',
            last_seen_at TIMESTAMP WITH TIME ZONE,
            token_version INTEGER NOT NULL DEFAULT 1,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
          ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMP WITH TIME ZONE;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

          CREATE TABLE IF NOT EXISTS app_call_records (
            id VARCHAR(64) PRIMARY KEY,
            caller VARCHAR(32) NOT NULL,
            callee VARCHAR(32) NOT NULL,
            call_type VARCHAR(16) NOT NULL DEFAULT 'audio',
            status VARCHAR(24) NOT NULL,
            end_reason VARCHAR(64),
            started_at TIMESTAMP WITH TIME ZONE NOT NULL,
            ended_at TIMESTAMP WITH TIME ZONE,
            duration_seconds INTEGER DEFAULT 0,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          ALTER TABLE app_call_records ADD COLUMN IF NOT EXISTS call_type VARCHAR(16) NOT NULL DEFAULT 'audio';
          ALTER TABLE app_call_records ADD COLUMN IF NOT EXISTS end_reason VARCHAR(64);

          CREATE INDEX IF NOT EXISTS idx_call_caller ON app_call_records(caller);
          CREATE INDEX IF NOT EXISTS idx_call_callee ON app_call_records(callee);

          CREATE TABLE IF NOT EXISTS contacts (
            owner_username VARCHAR(32) NOT NULL,
            contact_username VARCHAR(32) NOT NULL,
            nickname VARCHAR(64),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (owner_username, contact_username)
          );

          CREATE TABLE IF NOT EXISTS user_blocks (
            blocker_username VARCHAR(32) NOT NULL,
            blocked_username VARCHAR(32) NOT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (blocker_username, blocked_username)
          );

          CREATE TABLE IF NOT EXISTS conversations (
            id VARCHAR(64) PRIMARY KEY,
            user_a VARCHAR(32) NOT NULL,
            user_b VARCHAR(32) NOT NULL,
            last_message_at TIMESTAMP WITH TIME ZONE,
            last_message_preview TEXT,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (user_a, user_b)
          );

          CREATE INDEX IF NOT EXISTS idx_conv_user_a ON conversations(user_a);
          CREATE INDEX IF NOT EXISTS idx_conv_user_b ON conversations(user_b);

          CREATE TABLE IF NOT EXISTS messages (
            id VARCHAR(64) PRIMARY KEY,
            conversation_id VARCHAR(64) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            sender_username VARCHAR(32) NOT NULL,
            recipient_username VARCHAR(32) NOT NULL,
            body TEXT NOT NULL DEFAULT '',
            message_type VARCHAR(16) NOT NULL DEFAULT 'text',
            attachment_name VARCHAR(128),
            attachment_mime VARCHAR(64),
            attachment_size INTEGER,
            attachment_data TEXT,
            status VARCHAR(16) NOT NULL DEFAULT 'sent',
            delivered_at TIMESTAMP WITH TIME ZONE,
            read_at TIMESTAMP WITH TIME ZONE,
            client_msg_id VARCHAR(64),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_messages_recipient_status ON messages(recipient_username, status);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_id
            ON messages(sender_username, client_msg_id)
            WHERE client_msg_id IS NOT NULL;

          CREATE TABLE IF NOT EXISTS sam_tokens (
            id VARCHAR(64) PRIMARY KEY,
            owner_username VARCHAR(32) NOT NULL,
            name VARCHAR(64) NOT NULL,
            token_hash VARCHAR(64) UNIQUE NOT NULL,
            scopes_json TEXT NOT NULL,
            revoked_at TIMESTAMP WITH TIME ZONE,
            last_used_at TIMESTAMP WITH TIME ZONE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE INDEX IF NOT EXISTS idx_sam_tokens_owner ON sam_tokens(owner_username);

          CREATE TABLE IF NOT EXISTS sam_approvals (
            id VARCHAR(64) PRIMARY KEY,
            owner_username VARCHAR(32) NOT NULL,
            token_id VARCHAR(64),
            action VARCHAR(32) NOT NULL,
            target_username VARCHAR(32) NOT NULL,
            payload_json TEXT NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
            resolved_at TIMESTAMP WITH TIME ZONE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE INDEX IF NOT EXISTS idx_sam_approvals_owner ON sam_approvals(owner_username, created_at DESC);

          CREATE TABLE IF NOT EXISTS sam_audit_logs (
            id VARCHAR(64) PRIMARY KEY,
            owner_username VARCHAR(32) NOT NULL,
            token_id VARCHAR(64),
            action VARCHAR(64) NOT NULL,
            target VARCHAR(64),
            status VARCHAR(24) NOT NULL,
            detail_json TEXT,
            ip VARCHAR(64),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE INDEX IF NOT EXISTS idx_sam_audit_owner ON sam_audit_logs(owner_username, created_at DESC);

          CREATE TABLE IF NOT EXISTS telephony_calls (
            id VARCHAR(64) PRIMARY KEY,
            call_id VARCHAR(64) NOT NULL,
            target_number VARCHAR(32) NOT NULL,
            country_code VARCHAR(8) NOT NULL,
            provider_name VARCHAR(64) NOT NULL,
            is_simulated BOOLEAN DEFAULT TRUE,
            state VARCHAR(24) NOT NULL,
            started_at TIMESTAMP WITH TIME ZONE NOT NULL,
            ended_at TIMESTAMP WITH TIME ZONE,
            duration_seconds INTEGER DEFAULT 0,
            end_reason TEXT,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS telephony_favorites (
            id VARCHAR(64) PRIMARY KEY,
            name VARCHAR(64) NOT NULL,
            phone_number VARCHAR(32) NOT NULL,
            country_code VARCHAR(8) NOT NULL,
            dial_code VARCHAR(8) NOT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );
        `);
        await client.query('COMMIT');
        this.initialized = true;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        this.initPromise = null;
        throw err;
      } finally {
        client.release();
      }
    })();

    return this.initPromise;
  }

  async checkHealth() {
    try {
      const start = Date.now();
      const res = await this.pool.query('SELECT 1');
      return { connected: res.rowCount === 1, latencyMs: Date.now() - start };
    } catch (err) {
      return { connected: false, error: err.message };
    }
  }

  async transaction(callback) {
    await this.initSchema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // ---------------- Users & Profiles ----------------

  async getUser(username) {
    if (!username) return null;
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, username, display_name AS "displayName", password_hash AS "passwordHash",
              avatar_url AS "avatarUrl", bio, last_seen_at AS "lastSeenAt",
              token_version AS "tokenVersion", created_at AS "createdAt"
       FROM users WHERE LOWER(username) = LOWER($1)`,
      [username.trim()]
    );
    return res.rows[0] || null;
  }

  async getUserById(id) {
    if (!id) return null;
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, username, display_name AS "displayName", password_hash AS "passwordHash",
              avatar_url AS "avatarUrl", bio, last_seen_at AS "lastSeenAt",
              token_version AS "tokenVersion", created_at AS "createdAt"
       FROM users WHERE id = $1`,
      [id]
    );
    return res.rows[0] || null;
  }

  async createUser(user) {
    await this.initSchema();
    const key = user.username.toLowerCase().trim();
    const id = 'usr_' + crypto.randomBytes(6).toString('hex');
    const displayName = (user.displayName || user.username).trim().slice(0, 64);
    const createdAt = new Date().toISOString();

    try {
      const res = await this.pool.query(
        `INSERT INTO users (id, username, display_name, password_hash, avatar_url, bio, token_version, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $7)
         RETURNING id, username, display_name AS "displayName", password_hash AS "passwordHash",
                   avatar_url AS "avatarUrl", bio, last_seen_at AS "lastSeenAt",
                   token_version AS "tokenVersion", created_at AS "createdAt"`,
        [id, key, displayName, user.passwordHash, user.avatarUrl || null, (user.bio || '').slice(0, 200), createdAt]
      );
      return res.rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw new Error('Username already exists');
      }
      throw err;
    }
  }

  async updateUserProfile(username, updates) {
    await this.initSchema();
    const setClauses = [];
    const values = [username.toLowerCase().trim()];
    let idx = 2;

    if (updates.displayName !== undefined) {
      setClauses.push(`display_name = $${idx++}`);
      values.push(String(updates.displayName).trim().slice(0, 64));
    }
    if (updates.bio !== undefined) {
      setClauses.push(`bio = $${idx++}`);
      values.push(String(updates.bio || '').trim().slice(0, 200));
    }
    if (updates.avatarUrl !== undefined) {
      setClauses.push(`avatar_url = $${idx++}`);
      values.push(updates.avatarUrl || null);
    }

    if (setClauses.length === 0) return this.getUser(username);

    const res = await this.pool.query(
      `UPDATE users SET ${setClauses.join(', ')}
       WHERE LOWER(username) = LOWER($1)
       RETURNING id, username, display_name AS "displayName",
                 avatar_url AS "avatarUrl", bio, last_seen_at AS "lastSeenAt",
                 token_version AS "tokenVersion", created_at AS "createdAt"`,
      values
    );
    return res.rows[0] || null;
  }

  async updateLastSeen(username, isoTimestamp = new Date().toISOString()) {
    if (!username) return;
    await this.initSchema();
    await this.pool.query(
      `UPDATE users SET last_seen_at = $2 WHERE LOWER(username) = LOWER($1)`,
      [username.toLowerCase().trim(), isoTimestamp]
    );
  }

  async incrementTokenVersion(username) {
    await this.initSchema();
    const res = await this.pool.query(
      `UPDATE users SET token_version = COALESCE(token_version, 1) + 1
       WHERE LOWER(username) = LOWER($1)
       RETURNING token_version AS "tokenVersion"`,
      [username.toLowerCase().trim()]
    );
    return res.rows[0]?.tokenVersion || 1;
  }

  async searchUsers(query, excludeUsername) {
    await this.initSchema();
    const q = `%${(query || '').toLowerCase().trim()}%`;
    const exclude = (excludeUsername || '').toLowerCase().trim();

    const res = await this.pool.query(
      `SELECT username, display_name AS "displayName", avatar_url AS "avatarUrl",
              bio, last_seen_at AS "lastSeenAt"
       FROM users
       WHERE LOWER(username) != LOWER($1)
         AND (LOWER(username) LIKE $2 OR LOWER(display_name) LIKE $2)
       ORDER BY username ASC
       LIMIT 30`,
      [exclude, q]
    );
    return res.rows;
  }

  // ---------------- Contacts & Blocks ----------------

  async getContacts(ownerUsername) {
    await this.initSchema();
    const owner = ownerUsername.toLowerCase().trim();
    const res = await this.pool.query(
      `SELECT c.contact_username AS username,
              c.nickname,
              c.created_at AS "addedAt",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl",
              u.bio,
              u.last_seen_at AS "lastSeenAt"
       FROM contacts c
       JOIN users u ON LOWER(u.username) = LOWER(c.contact_username)
       WHERE LOWER(c.owner_username) = LOWER($1)
       ORDER BY u.display_name ASC`,
      [owner]
    );
    return res.rows;
  }

  async addContact(ownerUsername, contactUsername, nickname = null) {
    await this.initSchema();
    const owner = ownerUsername.toLowerCase().trim();
    const contact = contactUsername.toLowerCase().trim();
    await this.pool.query(
      `INSERT INTO contacts (owner_username, contact_username, nickname)
       VALUES ($1, $2, $3)
       ON CONFLICT (owner_username, contact_username)
       DO UPDATE SET nickname = COALESCE(EXCLUDED.nickname, contacts.nickname)`,
      [owner, contact, nickname ? String(nickname).trim().slice(0, 64) : null]
    );
    return { ownerUsername: owner, contactUsername: contact, nickname };
  }

  async removeContact(ownerUsername, contactUsername) {
    await this.initSchema();
    await this.pool.query(
      `DELETE FROM contacts WHERE LOWER(owner_username) = LOWER($1) AND LOWER(contact_username) = LOWER($2)`,
      [ownerUsername.trim(), contactUsername.trim()]
    );
    return true;
  }

  async getBlocks(blockerUsername) {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT b.blocked_username AS username,
              b.created_at AS "blockedAt",
              u.display_name AS "displayName",
              u.avatar_url AS "avatarUrl"
       FROM user_blocks b
       LEFT JOIN users u ON LOWER(u.username) = LOWER(b.blocked_username)
       WHERE LOWER(b.blocker_username) = LOWER($1)
       ORDER BY b.created_at DESC`,
      [blockerUsername.trim()]
    );
    return res.rows;
  }

  async blockUser(blockerUsername, blockedUsername) {
    await this.initSchema();
    const blocker = blockerUsername.toLowerCase().trim();
    const blocked = blockedUsername.toLowerCase().trim();
    await this.pool.query(
      `INSERT INTO user_blocks (blocker_username, blocked_username)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [blocker, blocked]
    );
    return { blockerUsername: blocker, blockedUsername: blocked };
  }

  async unblockUser(blockerUsername, blockedUsername) {
    await this.initSchema();
    await this.pool.query(
      `DELETE FROM user_blocks WHERE LOWER(blocker_username) = LOWER($1) AND LOWER(blocked_username) = LOWER($2)`,
      [blockerUsername.trim(), blockedUsername.trim()]
    );
    return true;
  }

  async isBlockedEitherWay(userA, userB) {
    await this.initSchema();
    const a = userA.toLowerCase().trim();
    const b = userB.toLowerCase().trim();
    const res = await this.pool.query(
      `SELECT 1 FROM user_blocks
       WHERE (LOWER(blocker_username) = $1 AND LOWER(blocked_username) = $2)
          OR (LOWER(blocker_username) = $2 AND LOWER(blocked_username) = $1)
       LIMIT 1`,
      [a, b]
    );
    return res.rowCount > 0;
  }

  // ---------------- Conversations & Messaging ----------------

  async getOrCreateConversation(userA, userB) {
    await this.initSchema();
    const [u1, u2] = canonicalPair(userA, userB);
    const id = makeConversationId(u1, u2);
    const res = await this.pool.query(
      `INSERT INTO conversations (id, user_a, user_b)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_a, user_b) DO UPDATE SET id = conversations.id
       RETURNING id, user_a AS "userA", user_b AS "userB",
                 last_message_at AS "lastMessageAt",
                 last_message_preview AS "lastMessagePreview",
                 created_at AS "createdAt"`,
      [id, u1, u2]
    );
    return res.rows[0];
  }

  async getConversations(username) {
    await this.initSchema();
    const u = username.toLowerCase().trim();
    const res = await this.pool.query(
      `SELECT c.id,
              CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END AS "peerUsername",
              c.last_message_at AS "lastMessageAt",
              c.last_message_preview AS "lastMessagePreview",
              c.created_at AS "createdAt",
              u.display_name AS "peerDisplayName",
              u.avatar_url AS "peerAvatarUrl",
              u.last_seen_at AS "peerLastSeenAt",
              (
                SELECT COUNT(*)::int FROM messages m
                WHERE m.conversation_id = c.id
                  AND LOWER(m.recipient_username) = $1
                  AND m.status != 'read'
              ) AS "unreadCount",
              EXISTS (
                SELECT 1 FROM user_blocks b
                WHERE b.blocker_username = $1
                  AND b.blocked_username = (CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END)
              ) AS "isBlocked"
       FROM conversations c
       LEFT JOIN users u ON u.username = (CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END)
       WHERE c.user_a = $1 OR c.user_b = $1
       ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`,
      [u]
    );
    return res.rows;
  }

  _mapMessageRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      conversationId: row.conversationId,
      sender: row.sender,
      recipient: row.recipient,
      body: row.body,
      messageType: row.messageType,
      attachment: row.attachmentData
        ? {
            name: row.attachmentName,
            mime: row.attachmentMime,
            size: row.attachmentSize,
            dataUrl: row.attachmentData,
          }
        : null,
      status: row.status,
      deliveredAt: row.deliveredAt,
      readAt: row.readAt,
      clientMsgId: row.clientMsgId,
      createdAt: row.createdAt,
    };
  }

  async addMessage(msg) {
    await this.initSchema();
    const sender = msg.sender.toLowerCase().trim();
    const recipient = msg.recipient.toLowerCase().trim();
    const conv = await this.getOrCreateConversation(sender, recipient);

    // Idempotency check on (sender, clientMsgId)
    if (msg.clientMsgId) {
      const existing = await this.pool.query(
        `SELECT id, conversation_id AS "conversationId", sender_username AS sender,
                recipient_username AS recipient, body, message_type AS "messageType",
                attachment_name AS "attachmentName", attachment_mime AS "attachmentMime",
                attachment_size AS "attachmentSize", attachment_data AS "attachmentData",
                status, delivered_at AS "deliveredAt", read_at AS "readAt",
                client_msg_id AS "clientMsgId", created_at AS "createdAt"
         FROM messages WHERE sender_username = $1 AND client_msg_id = $2`,
        [sender, msg.clientMsgId]
      );
      if (existing.rows[0]) {
        return { message: this._mapMessageRow(existing.rows[0]), duplicate: true };
      }
    }

    const id = msg.id || 'msg_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex');
    const createdAt = msg.createdAt || new Date().toISOString();
    const preview =
      msg.messageType === 'image'
        ? msg.body
          ? `📷 ${msg.body.slice(0, 60)}`
          : '📷 Photo'
        : String(msg.body || '').slice(0, 80);

    const res = await this.pool.query(
      `INSERT INTO messages (
         id, conversation_id, sender_username, recipient_username, body,
         message_type, attachment_name, attachment_mime, attachment_size, attachment_data,
         status, delivered_at, read_at, client_msg_id, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id, conversation_id AS "conversationId", sender_username AS sender,
                 recipient_username AS recipient, body, message_type AS "messageType",
                 attachment_name AS "attachmentName", attachment_mime AS "attachmentMime",
                 attachment_size AS "attachmentSize", attachment_data AS "attachmentData",
                 status, delivered_at AS "deliveredAt", read_at AS "readAt",
                 client_msg_id AS "clientMsgId", created_at AS "createdAt"`,
      [
        id,
        conv.id,
        sender,
        recipient,
        String(msg.body || ''),
        msg.messageType || 'text',
        msg.attachment?.name || null,
        msg.attachment?.mime || null,
        msg.attachment?.size || null,
        msg.attachment?.dataUrl || null,
        msg.status || 'sent',
        msg.deliveredAt || null,
        msg.readAt || null,
        msg.clientMsgId || null,
        createdAt,
      ]
    );

    await this.pool.query(
      `UPDATE conversations SET last_message_at = $2, last_message_preview = $3 WHERE id = $1`,
      [conv.id, createdAt, preview]
    );

    return { message: this._mapMessageRow(res.rows[0]), duplicate: false };
  }

  async getMessages(conversationId, { before = null, limit = 50 } = {}) {
    await this.initSchema();
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const params = [conversationId];
    let whereExtra = '';
    if (before) {
      params.push(before);
      whereExtra = `AND created_at < $2`;
    }
    params.push(safeLimit + 1);

    const res = await this.pool.query(
      `SELECT id, conversation_id AS "conversationId", sender_username AS sender,
              recipient_username AS recipient, body, message_type AS "messageType",
              attachment_name AS "attachmentName", attachment_mime AS "attachmentMime",
              attachment_size AS "attachmentSize", attachment_data AS "attachmentData",
              status, delivered_at AS "deliveredAt", read_at AS "readAt",
              client_msg_id AS "clientMsgId", created_at AS "createdAt"
       FROM messages
       WHERE conversation_id = $1 ${whereExtra}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params
    );

    const hasMore = res.rows.length > safeLimit;
    const rows = hasMore ? res.rows.slice(0, safeLimit) : res.rows;
    return {
      messages: rows.reverse().map((r) => this._mapMessageRow(r)),
      hasMore,
      nextBefore: hasMore && rows[0] ? rows[0].createdAt : null,
    };
  }

  async getMessagesSince(username, sinceIso = null) {
    await this.initSchema();
    const u = username.toLowerCase().trim();
    const params = [u];
    let whereExtra = '';
    if (sinceIso) {
      params.push(sinceIso);
      whereExtra = `AND created_at > $2`;
    }
    const res = await this.pool.query(
      `SELECT id, conversation_id AS "conversationId", sender_username AS sender,
              recipient_username AS recipient, body, message_type AS "messageType",
              attachment_name AS "attachmentName", attachment_mime AS "attachmentMime",
              attachment_size AS "attachmentSize", attachment_data AS "attachmentData",
              status, delivered_at AS "deliveredAt", read_at AS "readAt",
              client_msg_id AS "clientMsgId", created_at AS "createdAt"
       FROM messages
       WHERE (sender_username = $1 OR recipient_username = $1) ${whereExtra}
       ORDER BY created_at ASC
       LIMIT 200`,
      params
    );
    return res.rows.map((r) => this._mapMessageRow(r));
  }

  async markMessageDelivered(messageId, recipientUsername) {
    await this.initSchema();
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE messages
       SET status = 'delivered', delivered_at = COALESCE(delivered_at, $3)
       WHERE id = $1 AND LOWER(recipient_username) = LOWER($2) AND status = 'sent'
       RETURNING id, conversation_id AS "conversationId", sender_username AS sender,
                 recipient_username AS recipient, status, delivered_at AS "deliveredAt"`,
      [messageId, recipientUsername.trim(), now]
    );
    return res.rows[0] || null;
  }

  async markConversationRead(conversationId, recipientUsername) {
    await this.initSchema();
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE messages
       SET status = 'read',
           delivered_at = COALESCE(delivered_at, $3),
           read_at = COALESCE(read_at, $3)
       WHERE conversation_id = $1
         AND LOWER(recipient_username) = LOWER($2)
         AND status != 'read'
       RETURNING id, sender_username AS sender`,
      [conversationId, recipientUsername.trim(), now]
    );
    return {
      conversationId,
      readAt: now,
      messageIds: res.rows.map((r) => r.id),
      senders: [...new Set(res.rows.map((r) => r.sender))],
    };
  }

  async getUnreadCount(username) {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM messages
       WHERE LOWER(recipient_username) = LOWER($1) AND status != 'read'`,
      [username.trim()]
    );
    return res.rows[0]?.count || 0;
  }

  // ---------------- App-to-App Call Records ----------------

  async addCallRecord(record) {
    await this.initSchema();
    const id = record.id || 'call_' + crypto.randomBytes(6).toString('hex');
    const startedAt = record.startedAt || new Date().toISOString();
    const endedAt = record.endedAt || null;
    const durationSeconds = record.durationSeconds || 0;
    const callType = record.callType === 'video' ? 'video' : 'audio';

    const res = await this.pool.query(
      `INSERT INTO app_call_records (id, caller, callee, call_type, status, end_reason, started_at, ended_at, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, caller, callee, call_type AS "callType", status, end_reason AS "endReason",
                 started_at AS "startedAt", ended_at AS "endedAt", duration_seconds AS "durationSeconds"`,
      [
        id,
        record.caller,
        record.callee,
        callType,
        record.status,
        record.endReason || null,
        startedAt,
        endedAt,
        durationSeconds,
      ]
    );
    return res.rows[0];
  }

  async updateCallRecord(id, updates) {
    await this.initSchema();
    const setClauses = [];
    const values = [id];
    let idx = 2;

    if (updates.status !== undefined) {
      setClauses.push(`status = $${idx++}`);
      values.push(updates.status);
    }
    if (updates.endReason !== undefined) {
      setClauses.push(`end_reason = $${idx++}`);
      values.push(updates.endReason);
    }
    if (updates.endedAt !== undefined) {
      setClauses.push(`ended_at = $${idx++}`);
      values.push(updates.endedAt);
    }
    if (updates.durationSeconds !== undefined) {
      setClauses.push(`duration_seconds = $${idx++}`);
      values.push(updates.durationSeconds);
    }

    if (setClauses.length === 0) return null;

    const res = await this.pool.query(
      `UPDATE app_call_records SET ${setClauses.join(', ')} WHERE id = $1
       RETURNING id, caller, callee, call_type AS "callType", status, end_reason AS "endReason",
                 started_at AS "startedAt", ended_at AS "endedAt", duration_seconds AS "durationSeconds"`,
      values
    );
    return res.rows[0] || null;
  }

  async getCallHistory(username) {
    await this.initSchema();
    const u = (username || '').toLowerCase().trim();
    const res = await this.pool.query(
      `SELECT id, caller, callee, call_type AS "callType", status, end_reason AS "endReason",
              started_at AS "startedAt", ended_at AS "endedAt", duration_seconds AS "durationSeconds"
       FROM app_call_records
       WHERE LOWER(caller) = LOWER($1) OR LOWER(callee) = LOWER($1)
       ORDER BY started_at DESC
       LIMIT 100`,
      [u]
    );
    return res.rows;
  }

  // ---------------- SAM Tokens, Approvals & Audit ----------------

  async createSamToken({ ownerUsername, name, tokenHash, scopes }) {
    await this.initSchema();
    const id = 'stk_' + crypto.randomBytes(8).toString('hex');
    const createdAt = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO sam_tokens (id, owner_username, name, token_hash, scopes_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, owner_username AS "ownerUsername", name, scopes_json AS "scopesJson",
                 revoked_at AS "revokedAt", last_used_at AS "lastUsedAt", created_at AS "createdAt"`,
      [id, ownerUsername.toLowerCase().trim(), name.trim().slice(0, 64), tokenHash, JSON.stringify(scopes), createdAt]
    );
    const row = res.rows[0];
    return { ...row, scopes: JSON.parse(row.scopesJson) };
  }

  async listSamTokens(ownerUsername) {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, owner_username AS "ownerUsername", name, scopes_json AS "scopesJson",
              revoked_at AS "revokedAt", last_used_at AS "lastUsedAt", created_at AS "createdAt"
       FROM sam_tokens
       WHERE LOWER(owner_username) = LOWER($1)
       ORDER BY created_at DESC`,
      [ownerUsername.trim()]
    );
    return res.rows.map((r) => ({ ...r, scopes: JSON.parse(r.scopesJson) }));
  }

  async findSamTokenByHash(tokenHash) {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, owner_username AS "ownerUsername", name, token_hash AS "tokenHash",
              scopes_json AS "scopesJson", revoked_at AS "revokedAt",
              last_used_at AS "lastUsedAt", created_at AS "createdAt"
       FROM sam_tokens WHERE token_hash = $1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;
    return { ...row, scopes: JSON.parse(row.scopesJson) };
  }

  async touchSamToken(id) {
    await this.initSchema();
    await this.pool.query(`UPDATE sam_tokens SET last_used_at = NOW() WHERE id = $1`, [id]);
  }

  async revokeSamToken(ownerUsername, id) {
    await this.initSchema();
    const res = await this.pool.query(
      `UPDATE sam_tokens SET revoked_at = NOW()
       WHERE id = $1 AND LOWER(owner_username) = LOWER($2) AND revoked_at IS NULL
       RETURNING id, revoked_at AS "revokedAt"`,
      [id, ownerUsername.trim()]
    );
    return res.rows[0] || null;
  }

  async createSamApproval({ ownerUsername, tokenId, action, targetUsername, payload, ttlSeconds = 300 }) {
    await this.initSchema();
    const id = 'apr_' + crypto.randomBytes(8).toString('hex');
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const res = await this.pool.query(
      `INSERT INTO sam_approvals (id, owner_username, token_id, action, target_username, payload_json, status, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)
       RETURNING id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
                 target_username AS "targetUsername", payload_json AS "payloadJson",
                 status, expires_at AS "expiresAt", resolved_at AS "resolvedAt", created_at AS "createdAt"`,
      [
        id,
        ownerUsername.toLowerCase().trim(),
        tokenId || null,
        action,
        targetUsername.toLowerCase().trim(),
        JSON.stringify(payload || {}),
        expiresAt,
        createdAt,
      ]
    );
    const row = res.rows[0];
    return { ...row, payload: JSON.parse(row.payloadJson) };
  }

  async getSamApproval(id) {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
              target_username AS "targetUsername", payload_json AS "payloadJson",
              status, expires_at AS "expiresAt", resolved_at AS "resolvedAt", created_at AS "createdAt"
       FROM sam_approvals WHERE id = $1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    return { ...row, payload: JSON.parse(row.payloadJson) };
  }

  async listSamApprovals(ownerUsername, status = null) {
    await this.initSchema();
    const params = [ownerUsername.trim()];
    let whereExtra = '';
    if (status) {
      params.push(status);
      whereExtra = `AND status = $2`;
    }
    const res = await this.pool.query(
      `SELECT id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
              target_username AS "targetUsername", payload_json AS "payloadJson",
              status, expires_at AS "expiresAt", resolved_at AS "resolvedAt", created_at AS "createdAt"
       FROM sam_approvals
       WHERE LOWER(owner_username) = LOWER($1) ${whereExtra}
       ORDER BY created_at DESC
       LIMIT 50`,
      params
    );
    return res.rows.map((r) => ({ ...r, payload: JSON.parse(r.payloadJson) }));
  }

  async resolveSamApproval(ownerUsername, id, decision) {
    await this.initSchema();
    const nextStatus = decision === 'approved' ? 'approved' : 'denied';
    const res = await this.pool.query(
      `UPDATE sam_approvals
       SET status = $3, resolved_at = NOW()
       WHERE id = $1
         AND LOWER(owner_username) = LOWER($2)
         AND status = 'pending'
         AND expires_at > NOW()
       RETURNING id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
                 target_username AS "targetUsername", payload_json AS "payloadJson",
                 status, expires_at AS "expiresAt", resolved_at AS "resolvedAt", created_at AS "createdAt"`,
      [id, ownerUsername.trim(), nextStatus]
    );
    const row = res.rows[0];
    if (!row) return null;
    return { ...row, payload: JSON.parse(row.payloadJson) };
  }

  async consumeSamApproval(id, ownerUsername, action, targetUsername, expectedPayload) {
    await this.initSchema();
    const res = await this.pool.query(
      `UPDATE sam_approvals
       SET status = 'consumed'
       WHERE id = $1
         AND LOWER(owner_username) = LOWER($2)
         AND action = $3
         AND LOWER(target_username) = LOWER($4)
         AND payload_json = $5
         AND status = 'approved'
         AND expires_at > NOW()
       RETURNING id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
                 target_username AS "targetUsername", payload_json AS "payloadJson",
                 status, expires_at AS "expiresAt", resolved_at AS "resolvedAt"`,
      [
        id,
        ownerUsername.trim(),
        action,
        targetUsername.trim(),
        JSON.stringify(expectedPayload || {}),
      ]
    );
    const row = res.rows[0];
    if (!row) return null;
    return { ...row, payload: JSON.parse(row.payloadJson) };
  }

  async addSamAuditLog({ ownerUsername, tokenId, action, target, status, detail, ip }) {
    await this.initSchema();
    const id = 'aud_' + crypto.randomBytes(6).toString('hex');
    const createdAt = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO sam_audit_logs (id, owner_username, token_id, action, target, status, detail_json, ip, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        ownerUsername.toLowerCase().trim(),
        tokenId || null,
        action,
        target || null,
        status,
        detail ? JSON.stringify(detail) : null,
        ip || null,
        createdAt,
      ]
    );
    return { id, ownerUsername, tokenId, action, target, status, detail, ip, createdAt };
  }

  async listSamAuditLogs(ownerUsername, limit = 50) {
    await this.initSchema();
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await this.pool.query(
      `SELECT id, owner_username AS "ownerUsername", token_id AS "tokenId", action,
              target, status, detail_json AS "detailJson", ip, created_at AS "createdAt"
       FROM sam_audit_logs
       WHERE LOWER(owner_username) = LOWER($1)
       ORDER BY created_at DESC
       LIMIT $2`,
      [ownerUsername.trim(), safeLimit]
    );
    return res.rows.map((r) => ({
      ...r,
      detail: r.detailJson ? JSON.parse(r.detailJson) : null,
    }));
  }

  // ---------------- Telephony ----------------

  async addTelephonyCall(call) {
    await this.initSchema();
    const id = call.id || 'tel_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
    const startedAt = call.startedAt || new Date().toISOString();
    const endedAt = call.endedAt || null;

    const res = await this.pool.query(
      `INSERT INTO telephony_calls (id, call_id, target_number, country_code, provider_name, is_simulated, state, started_at, ended_at, duration_seconds, end_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, call_id AS "callId", target_number AS "targetNumber", country_code AS "countryCode", provider_name AS "providerName", is_simulated AS "isSimulated", state, started_at AS "startedAt", duration_seconds AS "durationSeconds"`,
      [
        id,
        call.callId || id,
        call.targetNumber,
        call.countryCode,
        call.providerName,
        call.isSimulated !== false,
        call.state,
        startedAt,
        endedAt,
        call.durationSeconds || 0,
        call.endReason || null,
      ]
    );
    return res.rows[0];
  }

  async updateTelephonyCall(callId, updates) {
    await this.initSchema();
    const setClauses = [];
    const values = [callId];
    let idx = 2;

    if (updates.state !== undefined) {
      setClauses.push(`state = $${idx++}`);
      values.push(updates.state);
    }
    if (updates.durationSeconds !== undefined) {
      setClauses.push(`duration_seconds = $${idx++}`);
      values.push(updates.durationSeconds);
    }
    if (updates.endedAt !== undefined) {
      setClauses.push(`ended_at = $${idx++}`);
      values.push(updates.endedAt);
    }
    if (updates.endReason !== undefined) {
      setClauses.push(`end_reason = $${idx++}`);
      values.push(updates.endReason);
    }

    if (setClauses.length === 0) return null;

    const res = await this.pool.query(
      `UPDATE telephony_calls SET ${setClauses.join(', ')} WHERE call_id = $1 OR id = $1 RETURNING id, call_id AS "callId", state, duration_seconds AS "durationSeconds"`,
      values
    );
    return res.rows[0] || null;
  }

  async getRecentTelephonyCalls() {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, call_id AS "callId", target_number AS "targetNumber", country_code AS "countryCode", provider_name AS "providerName", is_simulated AS "isSimulated", state, started_at AS "startedAt", duration_seconds AS "durationSeconds"
       FROM telephony_calls
       ORDER BY started_at DESC
       LIMIT 100`
    );
    return res.rows;
  }

  async getFavorites() {
    await this.initSchema();
    const res = await this.pool.query(
      `SELECT id, name, phone_number AS "phoneNumber", country_code AS "countryCode", dial_code AS "dialCode"
       FROM telephony_favorites
       ORDER BY created_at DESC`
    );
    return res.rows;
  }

  async addFavorite(fav) {
    await this.initSchema();
    const id = 'fav_' + Math.random().toString(36).substring(2, 9);
    const res = await this.pool.query(
      `INSERT INTO telephony_favorites (id, name, phone_number, country_code, dial_code)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, phone_number AS "phoneNumber", country_code AS "countryCode", dial_code AS "dialCode"`,
      [id, fav.name || 'Contact', fav.phoneNumber, fav.countryCode || 'IN', fav.dialCode || '+91']
    );
    return res.rows[0];
  }

  async removeFavorite(id) {
    await this.initSchema();
    await this.pool.query(
      `DELETE FROM telephony_favorites WHERE id = $1 OR phone_number = $1`,
      [id]
    );
    return true;
  }

  async close() {
    await this.pool.end();
  }
}

module.exports = { PostgresAdapter, canonicalPair, makeConversationId };
