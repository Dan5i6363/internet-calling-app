const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const WebSocket = require('ws');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voipify-sig-test-'));
process.env.VOIPIFY_DATA_DIR = tmpDir;
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');

const { dbStore } = require('../server/db');
const { hashPassword, createToken, hashToken, generateApiToken } = require('../server/auth');
const { SignalingServer } = require('../server/signaling');

describe('WebSocket Signaling Security, Video, Multi-Tab & Messaging', () => {
  let server;
  let signaling;
  let port;
  let alice;
  let bob;
  let mallory;
  let tokenAlice;
  let tokenBob;
  let tokenMallory;
  const openSockets = [];

  before(async () => {
    const pw = hashPassword('StrongPass123!');
    alice = dbStore.createUser({ username: 'sig_alice', displayName: 'Alice', passwordHash: pw });
    bob = dbStore.createUser({ username: 'sig_bob', displayName: 'Bob', passwordHash: pw });
    mallory = dbStore.createUser({ username: 'sig_mallory', displayName: 'Mallory', passwordHash: pw });

    tokenAlice = createToken({ id: alice.id, username: alice.username, displayName: alice.displayName, tv: 1 });
    tokenBob = createToken({ id: bob.id, username: bob.username, displayName: bob.displayName, tv: 1 });
    tokenMallory = createToken({ id: mallory.id, username: mallory.username, displayName: mallory.displayName, tv: 1 });

    server = http.createServer();
    signaling = new SignalingServer(server);
    await new Promise((resolve) => server.listen(0, () => { port = server.address().port; resolve(); }));
  });

  after(() => {
    for (const ws of openSockets) {
      try { ws.terminate(); } catch {}
    }
    signaling.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    setTimeout(() => process.exit(0), 50);
  });

  function connectInBand(token, wsPath = '/ws') {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${port}${wsPath}`);
      openSockets.push(ws);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      });
      ws.on('message', function onFirst(raw) {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_success' || msg.type === 'sam_connected') {
          ws.off('message', onFirst);
          resolve(ws);
        } else if (msg.type === 'auth_error') {
          ws.off('message', onFirst);
          reject(new Error(msg.message));
        }
      });
      ws.on('error', reject);
    });
  }

  function waitForType(ws, type, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        ws.off('message', onMsg);
        reject(new Error(`Timeout waiting for ${type}`));
      }, timeoutMs);
      function onMsg(raw) {
        const msg = JSON.parse(raw.toString());
        if (msg.type === type) {
          clearTimeout(t);
          ws.off('message', onMsg);
          resolve(msg);
        }
      }
      ws.on('message', onMsg);
    });
  }

  test('in-band auth works and rejects malformed JSON safely', async () => {
    const ws = await connectInBand(tokenAlice);
    const errPromise = waitForType(ws, 'error');
    ws.send('{not-valid-json');
    const err = await errPromise;
    assert.equal(err.code, 'INVALID_JSON');
    ws.close();
  });

  test('third-party user cannot inject SDP offer, ICE candidate, or end another call', async () => {
    const wsAlice = await connectInBand(tokenAlice);
    const wsBob = await connectInBand(tokenBob);
    const wsMallory = await connectInBand(tokenMallory);

    const ringingP = waitForType(wsAlice, 'call_ringing');
    const incomingP = waitForType(wsBob, 'incoming_call');
    wsAlice.send(JSON.stringify({ type: 'call_initiate', targetUsername: bob.username, callType: 'video' }));

    const ringing = await ringingP;
    const incoming = await incomingP;
    assert.equal(incoming.callType, 'video');
    assert.equal(ringing.callType, 'video');
    const callId = ringing.callId;

    const acceptedP = waitForType(wsAlice, 'call_accepted');
    wsBob.send(JSON.stringify({ type: 'call_accept', callId }));
    const accepted = await acceptedP;
    assert.equal(accepted.state, 'connecting');

    // Mallory tries to inject offer
    const unauthOfferP = waitForType(wsMallory, 'call_error');
    wsMallory.send(JSON.stringify({ type: 'offer', callId, sdp: { type: 'offer', sdp: 'v=0\r\nm=audio 9 ...' } }));
    assert.equal((await unauthOfferP).code, 'UNAUTHORIZED');

    // Mallory tries to inject ICE candidate
    const unauthIceP = waitForType(wsMallory, 'call_error');
    wsMallory.send(JSON.stringify({ type: 'ice_candidate', callId, candidate: { candidate: 'candidate:evil' } }));
    assert.equal((await unauthIceP).code, 'UNAUTHORIZED');

    // Mallory tries to end the call
    const unauthEndP = waitForType(wsMallory, 'call_error');
    wsMallory.send(JSON.stringify({ type: 'call_end', callId }));
    assert.equal((await unauthEndP).code, 'UNAUTHORIZED');

    // Alice sends invalid SDP -> rejected
    const badSdpP = waitForType(wsAlice, 'call_error');
    wsAlice.send(JSON.stringify({ type: 'offer', callId, sdp: { type: 'bogus', sdp: '' } }));
    assert.equal((await badSdpP).code, 'INVALID_SDP');

    // Connected signal records honest talk time
    const connP = waitForType(wsBob, 'call_connected');
    wsAlice.send(JSON.stringify({ type: 'call_connected', callId }));
    await connP;

    const endP = waitForType(wsBob, 'call_ended');
    wsAlice.send(JSON.stringify({ type: 'call_end', callId }));
    await endP;

    const history = dbStore.getCallHistory(alice.username);
    assert.equal(history[0].callType, 'video');
    assert.equal(history[0].status, 'completed');
    assert.ok(history[0].durationSeconds >= 1);

    wsAlice.close();
    wsBob.close();
    wsMallory.close();
  });

  test('multi-tab callee gets call_handled_elsewhere when another tab accepts', async () => {
    const wsAlice = await connectInBand(tokenAlice);
    const wsBob1 = await connectInBand(tokenBob);
    const wsBob2 = await connectInBand(tokenBob);

    const ring1 = waitForType(wsBob1, 'incoming_call');
    const ring2 = waitForType(wsBob2, 'incoming_call');
    wsAlice.send(JSON.stringify({ type: 'call_initiate', targetUsername: bob.username, callType: 'audio' }));
    const { callId } = await ring1;
    await ring2;

    const handledP = waitForType(wsBob2, 'call_handled_elsewhere');
    wsBob1.send(JSON.stringify({ type: 'call_accept', callId }));
    const handled = await handledP;
    assert.equal(handled.callId, callId);
    assert.equal(handled.status, 'accepted');

    wsAlice.send(JSON.stringify({ type: 'call_end', callId }));
    await waitForType(wsBob1, 'call_ended');
    wsAlice.close();
    wsBob1.close();
    wsBob2.close();
  });

  test('real-time messaging persists, delivers, sends read receipts, and respects blocks', async () => {
    const wsAlice = await connectInBand(tokenAlice);
    const wsBob = await connectInBand(tokenBob);

    const bobMsgP = waitForType(wsBob, 'message_new');
    const aliceAckP = waitForType(wsAlice, 'message_ack');
    wsAlice.send(JSON.stringify({
      type: 'message_send',
      to: bob.username,
      body: 'Hello over real-time WS!',
      clientMsgId: 'cli_001',
    }));

    const ack = await aliceAckP;
    const received = await bobMsgP;
    assert.equal(ack.message.id, received.message.id);
    assert.equal(ack.message.status, 'delivered');

    // Read receipt
    const readP = waitForType(wsAlice, 'message_read');
    wsBob.send(JSON.stringify({ type: 'message_read', conversationId: received.message.conversationId }));
    const readEvent = await readP;
    assert.ok(readEvent.messageIds.includes(ack.message.id));

    // Block enforcement
    dbStore.blockUser(bob.username, alice.username);
    const blockMsgErr = waitForType(wsAlice, 'message_error');
    wsAlice.send(JSON.stringify({ type: 'message_send', to: bob.username, body: 'blocked!' }));
    assert.equal((await blockMsgErr).code, 'USER_BLOCKED');

    const blockCallErr = waitForType(wsAlice, 'call_error');
    wsAlice.send(JSON.stringify({ type: 'call_initiate', targetUsername: bob.username }));
    assert.equal((await blockCallErr).code, 'USER_BLOCKED');
    dbStore.unblockUser(bob.username, alice.username);

    wsAlice.close();
    wsBob.close();
  });

  test('SAM WebSocket receives scoped incoming events and rejects direct write actions', async () => {
    const plain = generateApiToken('vsam_');
    dbStore.createSamToken({
      ownerUsername: bob.username,
      name: 'Test SAM WS',
      tokenHash: hashToken(plain),
      scopes: ['events:read'],
    });

    const wsSam = await connectInBand(plain, '/ws/sam');
    const wsAlice = await connectInBand(tokenAlice);
    const wsBob = await connectInBand(tokenBob);

    // Direct action over SAM WS is rejected
    const roErrP = waitForType(wsSam, 'error');
    wsSam.send(JSON.stringify({ type: 'message_send', to: alice.username, body: 'silent' }));
    assert.equal((await roErrP).code, 'READ_ONLY_STREAM');

    // Incoming message notifies SAM listener without leaking image data
    const samEventP = waitForType(wsSam, 'message_received');
    wsAlice.send(JSON.stringify({ type: 'message_send', to: bob.username, body: 'Ping for SAM' }));
    const samEvent = await samEventP;
    assert.equal(samEvent.from, alice.username);
    assert.equal(samEvent.bodyPreview, 'Ping for SAM');

    wsSam.close();
    wsAlice.close();
    wsBob.close();
  });
});
