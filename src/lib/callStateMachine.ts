const {
  canTransition,
  transitionCallState,
  isCallTimerRunning,
  isCallActive,
  formatCallStatusLabel,
} = require('../../server/callStateMachine.js');

export type CallLifecycleState =
  | 'idle'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'failed';

export type CallEvent =
  | 'OUTGOING_INITIATED'
  | 'REMOTE_RINGING'
  | 'INCOMING_CALL'
  | 'CALL_ACCEPTED'
  | 'MEDIA_CONNECTED'
  | 'MEDIA_DISCONNECTED'
  | 'MEDIA_FAILED'
  | 'CALL_ENDED'
  | 'RESET';

export {
  canTransition,
  transitionCallState,
  isCallTimerRunning,
  isCallActive,
  formatCallStatusLabel,
};
