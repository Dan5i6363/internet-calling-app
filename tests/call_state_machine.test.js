const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  canTransition,
  transitionCallState,
  isCallTimerRunning,
  isCallActive,
  formatCallStatusLabel,
} = require('../server/callStateMachine');

describe('WebRTC Call State Machine', () => {
  test('never transitions directly from calling/ringing to connected on CALL_ACCEPTED', () => {
    const afterAcceptFromCalling = transitionCallState('calling', 'CALL_ACCEPTED');
    const afterAcceptFromRinging = transitionCallState('ringing', 'CALL_ACCEPTED');
    assert.equal(afterAcceptFromCalling, 'connecting');
    assert.equal(afterAcceptFromRinging, 'connecting');
    assert.equal(isCallTimerRunning('connecting'), false);
  });

  test('transitions to connected ONLY on MEDIA_CONNECTED and enables timer', () => {
    let state = 'idle';
    state = transitionCallState(state, 'OUTGOING_INITIATED');
    assert.equal(state, 'calling');
    state = transitionCallState(state, 'REMOTE_RINGING');
    assert.equal(state, 'ringing');
    state = transitionCallState(state, 'CALL_ACCEPTED');
    assert.equal(state, 'connecting');
    assert.equal(isCallTimerRunning(state), false);
    state = transitionCallState(state, 'MEDIA_CONNECTED');
    assert.equal(state, 'connected');
    assert.equal(isCallTimerRunning(state), true);
    assert.equal(isCallActive(state), true);
  });

  test('handles disconnect -> reconnecting -> connected recovery and failure', () => {
    let state = 'connected';
    state = transitionCallState(state, 'MEDIA_DISCONNECTED');
    assert.equal(state, 'reconnecting');
    assert.equal(isCallTimerRunning(state), true);
    assert.equal(transitionCallState(state, 'MEDIA_CONNECTED'), 'connected');
    assert.equal(transitionCallState(state, 'MEDIA_FAILED'), 'failed');
    assert.equal(canTransition('failed', 'connected'), false);
    assert.equal(transitionCallState('failed', 'RESET'), 'idle');
  });

  test('rejects invalid transition from idle directly to connected', () => {
    assert.equal(canTransition('idle', 'connected'), false);
    assert.equal(transitionCallState('idle', 'MEDIA_CONNECTED'), 'idle');
  });

  test('formats honest status labels for every lifecycle state', () => {
    assert.equal(formatCallStatusLabel('connecting', true), 'Connecting media...');
    assert.equal(formatCallStatusLabel('ringing', true), 'Ringing...');
    assert.equal(formatCallStatusLabel('reconnecting', true), 'Reconnecting...');
    assert.equal(formatCallStatusLabel('connected', true), 'Connected');
    assert.equal(formatCallStatusLabel('failed', true), 'Connection failed');
  });
});
