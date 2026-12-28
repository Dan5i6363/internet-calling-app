const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voipify-sam-test-'));
process.env.VOIPIFY_DATA_DIR = tmpDir;
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');

const { dbStore } = require('../server/db');
const { hashPassword, hashToken, generateApiToken } = require('../server/auth');
const { authenticateSamRequest, sanitizeScopes } = require('../server/samAuth');

describe('SAM Integration Security, Scopes, Approvals & Audit', () => {
  let owner;
  let contact;
  let plainToken;
  let tokenRecord;

  before(() => {
    const pw = hashPassword('OwnerPass123!');
    owner = dbStore.createUser({ username: 'sam_owner', displayName: 'Daniel', passwordHash: pw });
    contact = dbStore.createUser({ username: 'sam_friend', displayName: 'Friend', passwordHash: pw });
    dbStore.addContact(owner.username, contact.username);

    plainToken = generateApiToken('vsam_');
    tokenRecord = dbStore.createSamToken({
      ownerUsername: owner.username,
      name: 'SAM Test Token',
      tokenHash: hashToken(plainToken),
      scopes: ['status:read', 'contacts:read', 'messages:request', 'messages:send_approved'],
    });
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function makeMockReq(bearer) {
    return {
      headers: {
        get(name) {
          if (name.toLowerCase() === 'authorization') return bearer ? `Bearer ${bearer}` : null;
          return null;
        },
      },
    };
  }

  test('plaintext SAM token is never stored in DB and scopes are strictly enforced', async () => {
    const listed = dbStore.listSamTokens(owner.username);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].tokenHash, undefined);

    const okAuth = await authenticateSamRequest(makeMockReq(plainToken), dbStore, {
      requiredScope: 'contacts:read',
    });
    assert.equal(okAuth.ok, true);
    assert.equal(okAuth.ownerUsername, owner.username);

    const deniedScope = await authenticateSamRequest(makeMockReq(plainToken), dbStore, {
      requiredScope: 'calls:initiate_approved',
    });
    assert.equal(deniedScope.ok, false);
    assert.equal(deniedScope.status, 403);

    assert.deepEqual(sanitizeScopes(['status:read', 'admin:godmode']), ['status:read']);
  });

  test('human-in-the-loop approval is payload-bound and single-use', () => {
    const apr = dbStore.createSamApproval({
      ownerUsername: owner.username,
      tokenId: tokenRecord.id,
      action: 'send_message',
      targetUsername: contact.username,
      payload: { body: 'On my way!' },
      ttlSeconds: 120,
    });
    assert.equal(apr.status, 'pending');

    // Cannot consume while still pending
    assert.equal(
      dbStore.consumeSamApproval(apr.id, owner.username, 'send_message', contact.username, {
        body: 'On my way!',
      }),
      null
    );

    const approved = dbStore.resolveSamApproval(owner.username, apr.id, 'approved');
    assert.equal(approved.status, 'approved');

    // Tampered message body MUST fail
    assert.equal(
      dbStore.consumeSamApproval(apr.id, owner.username, 'send_message', contact.username, {
        body: 'Send me money instead!',
      }),
      null
    );

    // Exact payload succeeds once
    const consumed = dbStore.consumeSamApproval(
      apr.id,
      owner.username,
      'send_message',
      contact.username,
      { body: 'On my way!' }
    );
    assert.ok(consumed);
    assert.equal(consumed.status, 'consumed');

    // Replay MUST fail
    assert.equal(
      dbStore.consumeSamApproval(apr.id, owner.username, 'send_message', contact.username, {
        body: 'On my way!',
      }),
      null
    );
  });

  test('revoked SAM token fails immediately and audit logs persist', async () => {
    dbStore.addSamAuditLog({
      ownerUsername: owner.username,
      tokenId: tokenRecord.id,
      action: 'contacts.list',
      target: null,
      status: 'ok',
      detail: { count: 1 },
    });
    const logs = dbStore.listSamAuditLogs(owner.username, 10);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'contacts.list');

    const rev = dbStore.revokeSamToken(owner.username, tokenRecord.id);
    assert.ok(rev.revokedAt);

    const afterRevoke = await authenticateSamRequest(makeMockReq(plainToken), dbStore, {
      requiredScope: 'status:read',
    });
    assert.equal(afterRevoke.ok, false);
    assert.equal(afterRevoke.status, 401);
  });
});
