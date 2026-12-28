const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voipify-msg-test-'));
process.env.VOIPIFY_DATA_DIR = tmpDir;
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');

const { dbStore } = require('../server/db');
const { hashPassword, createToken, verifyToken } = require('../server/auth');
const { validateImageDataUrl, validateAvatarUrl } = require('../server/mediaValidation');
const { checkRateLimit, resetRateLimits } = require('../server/rateLimit');

describe('Messaging Persistence, Profiles, Contacts & Media Validation', () => {
  let alice;
  let bob;

  before(() => {
    const pw = hashPassword('SecurePass99!');
    alice = dbStore.createUser({ username: 'msg_alice', displayName: 'Alice', passwordHash: pw });
    bob = dbStore.createUser({ username: 'msg_bob', displayName: 'Bob', passwordHash: pw });
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('idempotent clientMsgId deduplication, pagination, unread counts, and read receipts', () => {
    const first = dbStore.addMessage({
      sender: alice.username,
      recipient: bob.username,
      body: 'Message 1',
      clientMsgId: 'dup_key_1',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    const dup = dbStore.addMessage({
      sender: alice.username,
      recipient: bob.username,
      body: 'Message 1 retry',
      clientMsgId: 'dup_key_1',
      createdAt: '2026-12-01T10:00:01.000Z',
    });
    assert.equal(first.duplicate, false);
    assert.equal(dup.duplicate, true);
    assert.equal(dup.message.id, first.message.id);

    dbStore.addMessage({
      sender: alice.username,
      recipient: bob.username,
      body: 'Message 2',
      createdAt: '2026-12-01T10:01:00.000Z',
    });
    dbStore.addMessage({
      sender: alice.username,
      recipient: bob.username,
      body: 'Message 3',
      createdAt: '2026-12-01T10:02:00.000Z',
    });

    const convId = dbStore.makeConversationId(alice.username, bob.username);
    assert.equal(convId, dbStore.makeConversationId(bob.username, alice.username));

    const page1 = dbStore.getMessages(convId, { limit: 2 });
    assert.equal(page1.messages.length, 2);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.messages[0].body, 'Message 2');
    assert.equal(page1.messages[1].body, 'Message 3');

    const page2 = dbStore.getMessages(convId, { before: page1.nextBefore, limit: 2 });
    assert.equal(page2.messages.length, 1);
    assert.equal(page2.hasMore, false);
    assert.equal(page2.messages[0].body, 'Message 1');

    assert.equal(dbStore.getUnreadCount(bob.username), 3);

    const synced = dbStore.getMessagesSince(bob.username, '2026-12-01T10:00:30.000Z');
    assert.equal(synced.length, 2);

    const readRes = dbStore.markConversationRead(convId, bob.username);
    assert.equal(readRes.messageIds.length, 3);
    assert.equal(dbStore.getUnreadCount(bob.username), 0);
  });

  test('profile updates, contacts, blocks, and token_version revocation work', () => {
    const updated = dbStore.updateUserProfile(alice.username, { displayName: 'Alice Updated', bio: 'Hello' });
    assert.equal(updated.displayName, 'Alice Updated');
    assert.equal(updated.bio, 'Hello');

    dbStore.addContact(alice.username, bob.username, 'Bobby');
    const contacts = dbStore.getContacts(alice.username);
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].nickname, 'Bobby');

    dbStore.blockUser(alice.username, bob.username);
    assert.equal(dbStore.isBlockedEitherWay(alice.username, bob.username), true);
    assert.equal(dbStore.isBlockedEitherWay(bob.username, alice.username), true);
    dbStore.unblockUser(alice.username, bob.username);
    assert.equal(dbStore.isBlockedEitherWay(alice.username, bob.username), false);

    dbStore.removeContact(alice.username, bob.username);
    assert.equal(dbStore.getContacts(alice.username).length, 0);

    const t1 = createToken({ id: alice.id, username: alice.username, tv: 1 });
    assert.equal(verifyToken(t1).tv, 1);
    const nextTv = dbStore.incrementTokenVersion(alice.username);
    assert.equal(nextTv, 2);
  });

  test('media validation accepts real PNG, rejects SVG XSS, forged magic bytes, and oversized images', () => {
    // Minimal 1x1 PNG
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const okPng = validateImageDataUrl(`data:image/png;base64,${pngBuf.toString('base64')}`);
    assert.equal(okPng.valid, true);
    assert.equal(okPng.mime, 'image/png');

    // SVG rejected
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)></svg>').toString('base64')}`;
    assert.equal(validateImageDataUrl(svg).valid, false);

    // Forged PNG containing HTML rejected
    const forged = `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`;
    assert.equal(validateImageDataUrl(forged).valid, false);

    // Oversized image rejected
    const huge = Buffer.concat([pngBuf, Buffer.alloc(300 * 1024)]);
    assert.equal(validateImageDataUrl(`data:image/png;base64,${huge.toString('base64')}`).valid, false);

    // Empty avatar clears cleanly
    assert.deepEqual(validateAvatarUrl(''), { valid: true, value: null });
  });

  test('sliding-window rate limiter blocks excess requests', () => {
    resetRateLimits();
    assert.equal(checkRateLimit('rl_test', 2, 10000).allowed, true);
    assert.equal(checkRateLimit('rl_test', 2, 10000).allowed, true);
    const blocked = checkRateLimit('rl_test', 2, 10000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds >= 1);
  });
});
