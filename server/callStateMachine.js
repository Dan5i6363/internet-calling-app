// Pure, deterministic WebRTC call state machine.
// Guarantees a call is NEVER marked 'connected' until media connectivity succeeds.

const CALL_STATES = new Set([
  'idle',
  'calling',
  'ringing',
  'connecting',
  'connected',
  'reconnecting',
  'ended',
  'failed',
]);

const ALLOWED_TRANSITIONS = {
  idle: new Set(['calling', 'ringing']),
  calling: new Set(['ringing', 'connecting', 'ended', 'failed', 'idle']),
  ringing: new Set(['connecting', 'ended', 'failed', 'idle']),
  connecting: new Set(['connected', 'reconnecting', 'ended', 'failed', 'idle']),
  connected: new Set(['reconnecting', 'ended', 'failed', 'idle']),
  reconnecting: new Set(['connected', 'ended', 'failed', 'idle']),
  ended: new Set(['idle']),
  failed: new Set(['idle']),
};

function canTransition(fromState, toState) {
  if (!CALL_STATES.has(fromState) || !CALL_STATES.has(toState)) return false;
  if (fromState === toState) return true;
  return ALLOWED_TRANSITIONS[fromState].has(toState);
}

function transitionCallState(currentState, event) {
  switch (event) {
    case 'OUTGOING_INITIATED':
      return canTransition(currentState, 'calling') ? 'calling' : currentState;
    case 'REMOTE_RINGING':
    case 'INCOMING_CALL':
      return canTransition(currentState, 'ringing') ? 'ringing' : currentState;
    case 'CALL_ACCEPTED':
      // Explicitly move to 'connecting', NEVER directly to 'connected'!
      return canTransition(currentState, 'connecting') ? 'connecting' : currentState;
    case 'MEDIA_CONNECTED':
      return canTransition(currentState, 'connected') ? 'connected' : currentState;
    case 'MEDIA_DISCONNECTED':
      return canTransition(currentState, 'reconnecting') ? 'reconnecting' : currentState;
    case 'MEDIA_FAILED':
      return canTransition(currentState, 'failed') ? 'failed' : currentState;
    case 'CALL_ENDED':
      return canTransition(currentState, 'ended') ? 'ended' : currentState;
    case 'RESET':
      return 'idle';
    default:
      return currentState;
  }
}

function isCallTimerRunning(state) {
  return state === 'connected' || state === 'reconnecting';
}

function isCallActive(state) {
  return (
    state === 'calling' ||
    state === 'ringing' ||
    state === 'connecting' ||
    state === 'connected' ||
    state === 'reconnecting'
  );
}

function formatCallStatusLabel(state, isOutgoing) {
  switch (state) {
    case 'calling':
      return 'Calling...';
    case 'ringing':
      return isOutgoing ? 'Ringing...' : 'Incoming...';
    case 'connecting':
      return 'Connecting media...';
    case 'connected':
      return 'Connected';
    case 'reconnecting':
      return 'Reconnecting...';
    case 'ended':
      return 'Call ended';
    case 'failed':
      return 'Connection failed';
    default:
      return 'Idle';
  }
}

module.exports = {
  CALL_STATES,
  ALLOWED_TRANSITIONS,
  canTransition,
  transitionCallState,
  isCallTimerRunning,
  isCallActive,
  formatCallStatusLabel,
};
