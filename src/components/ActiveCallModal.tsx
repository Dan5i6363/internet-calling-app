'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  RefreshCw,
  Volume2,
  Activity,
  ChevronDown,
  ChevronUp,
  User,
  ShieldCheck,
  Wifi,
  AlertTriangle,
} from 'lucide-react';
import { WebRTCDiagnostics } from '../lib/webrtcClient';
import { CallLifecycleState, formatCallStatusLabel, isCallTimerRunning } from '../lib/callStateMachine';
import { AudioVisualizer } from './AudioVisualizer';

interface ActiveCallModalProps {
  peerUsername: string;
  peerDisplayName?: string;
  isOutgoing: boolean;
  callType: 'audio' | 'video';
  callState: CallLifecycleState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  diagnostics: WebRTCDiagnostics | null;
  isMuted: boolean;
  isCameraEnabled: boolean;
  hasLocalVideo: boolean;
  mediaWarning?: string | null;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onEndCall: () => void;
}

export const ActiveCallModal: React.FC<ActiveCallModalProps> = ({
  peerUsername,
  peerDisplayName,
  isOutgoing,
  callType,
  callState,
  localStream,
  remoteStream,
  diagnostics,
  isMuted,
  isCameraEnabled,
  hasLocalVideo,
  mediaWarning,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
  onEndCall,
}) => {
  const [duration, setDuration] = useState(0);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const timerRunning = isCallTimerRunning(callState);

  useEffect(() => {
    if (!timerRunning) {
      if (callState !== 'reconnecting') setDuration(0);
      return;
    }
    const interval = setInterval(() => {
      setDuration((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [timerRunning, callState]);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, hasLocalVideo, isCameraEnabled]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const hasRemoteVideo = Boolean(
    remoteStream && remoteStream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const showVideoLayout = callType === 'video' || hasRemoteVideo || hasLocalVideo;

  const statusText =
    callState === 'connected'
      ? `Connected • ${formatTime(duration)}`
      : callState === 'reconnecting'
      ? `Reconnecting... • ${formatTime(duration)}`
      : formatCallStatusLabel(callState, isOutgoing);

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-slate-950 p-4 md:p-8 text-slate-100 overflow-hidden">
      {/* Remote Video Background */}
      {showVideoLayout && hasRemoteVideo && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover bg-black"
        />
      )}

      {/* Subtle dark vignette over video for control legibility */}
      {showVideoLayout && hasRemoteVideo && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/75" />
      )}

      {/* Header */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/80 border border-slate-700 text-xs font-medium text-emerald-400 backdrop-blur">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>DTLS-SRTP P2P {showVideoLayout ? 'Video' : 'Audio'}</span>
        </div>

        <button
          onClick={() => setShowDiagnostics(!showDiagnostics)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium backdrop-blur transition-colors ${
            showDiagnostics
              ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
              : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Diagnostics</span>
          {showDiagnostics ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {/* Warning banner (e.g., camera denied fallback) */}
      {mediaWarning && (
        <div className="relative z-10 mx-auto mt-3 max-w-md flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs backdrop-blur">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{mediaWarning}</span>
        </div>
      )}

      {/* Main Peer Info / Audio Visualizer */}
      <div
        className={`relative z-10 flex flex-col items-center justify-center my-auto ${
          hasRemoteVideo ? 'self-start mt-4 items-start' : ''
        }`}
      >
        {!hasRemoteVideo && (
          <div className="relative mb-6">
            <div
              className={`w-28 h-28 md:w-36 md:h-36 rounded-full flex items-center justify-center border-4 ${
                callState === 'connected'
                  ? 'border-emerald-500 shadow-xl shadow-emerald-500/20'
                  : callState === 'reconnecting'
                  ? 'border-amber-500 animate-pulse'
                  : 'border-slate-700 animate-pulse'
              } bg-slate-900`}
            >
              <User className="w-14 h-14 text-slate-400" />
            </div>
          </div>
        )}

        <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-white drop-shadow mb-0.5">
          {peerDisplayName || peerUsername}
        </h2>
        <p className="text-sm font-medium text-slate-300 drop-shadow mb-3">@{peerUsername}</p>

        <div
          className={`px-4 py-1.5 rounded-full text-xs md:text-sm font-semibold tracking-wide flex items-center gap-2 backdrop-blur ${
            callState === 'connected'
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
              : callState === 'failed'
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              : 'bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse'
          }`}
        >
          {callState === 'connected' && (
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
          )}
          <span>{statusText}</span>
        </div>

        {!hasRemoteVideo && (
          <div className="mt-6 w-full max-w-xs">
            <AudioVisualizer
              stream={remoteStream || localStream}
              isActive={callState === 'connected'}
              color={callState === 'connected' ? '#10b981' : '#64748b'}
            />
          </div>
        )}
      </div>

      {/* Local Video PiP */}
      {hasLocalVideo && (
        <div className="absolute right-4 bottom-28 md:right-8 md:bottom-32 z-20 w-28 h-40 md:w-44 md:h-32 rounded-2xl overflow-hidden border-2 border-slate-700 bg-slate-900 shadow-2xl">
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`h-full w-full object-cover scale-x-[-1] ${isCameraEnabled ? '' : 'opacity-20'}`}
          />
          {!isCameraEnabled && (
            <div className="absolute inset-0 flex items-center justify-center text-slate-300">
              <VideoOff className="h-6 w-6" />
            </div>
          )}
        </div>
      )}

      {/* Diagnostics Drawer */}
      {showDiagnostics && (
        <div className="relative z-20 mb-4 rounded-2xl bg-slate-900/90 border border-slate-700 p-4 text-xs font-mono backdrop-blur-md">
          <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-800">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Wifi className="h-3.5 w-3.5 text-emerald-400" /> WebRTC Telemetry
            </span>
            <span className="text-slate-400">ICE: {diagnostics?.iceConnectionState || 'checking'}</span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-slate-300">
            <div>
              <span className="text-slate-500 block">Peer State</span>
              <span className="font-semibold text-emerald-400">
                {diagnostics?.connectionState || callState}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">RTT</span>
              <span className="font-semibold">
                {diagnostics?.rttMs !== null && diagnostics?.rttMs !== undefined
                  ? `${diagnostics.rttMs} ms`
                  : 'measuring...'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Jitter / Loss</span>
              <span className="font-semibold">
                {diagnostics?.jitterMs ?? 0} ms / {diagnostics?.packetLossPercent ?? 0}%
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Bitrate</span>
              <span className="font-semibold">{diagnostics?.bitrateKbps ?? 0} kbps</span>
            </div>
            <div>
              <span className="text-slate-500 block">Codec / Video</span>
              <span className="font-semibold">
                {diagnostics?.codec || 'OPUS'}
                {diagnostics?.videoResolution
                  ? ` • ${diagnostics.videoResolution}${diagnostics.videoFps ? `@${diagnostics.videoFps}` : ''}`
                  : ''}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">ICE Path</span>
              <span className="font-semibold text-amber-400">
                {diagnostics?.localCandidateType || '—'} → {diagnostics?.remoteCandidateType || '—'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Call Action Bar */}
      <div className="relative z-20 flex items-center justify-center gap-4 md:gap-6 pb-3 safe-pb">
        <button
          onClick={onToggleMute}
          aria-label={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
          className={`flex h-14 w-14 md:h-16 md:w-16 items-center justify-center rounded-full transition-all active:scale-95 ${
            isMuted
              ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60'
              : 'bg-slate-800/90 text-slate-100 border border-slate-700 hover:bg-slate-700'
          }`}
        >
          {isMuted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
        </button>

        {hasLocalVideo && (
          <>
            <button
              onClick={onToggleCamera}
              aria-label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
              className={`flex h-14 w-14 md:h-16 md:w-16 items-center justify-center rounded-full transition-all active:scale-95 ${
                !isCameraEnabled
                  ? 'bg-rose-500/25 text-rose-300 border border-rose-500/60'
                  : 'bg-slate-800/90 text-slate-100 border border-slate-700 hover:bg-slate-700'
              }`}
            >
              {isCameraEnabled ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
            </button>

            <button
              onClick={onSwitchCamera}
              aria-label="Switch camera"
              title="Switch camera"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-800/90 text-slate-100 border border-slate-700 hover:bg-slate-700 active:scale-95 transition-all"
            >
              <RefreshCw className="h-5 w-5" />
            </button>
          </>
        )}

        <button
          onClick={onEndCall}
          aria-label="Hang up call"
          className="flex h-16 w-16 md:h-18 md:w-18 items-center justify-center rounded-full bg-rose-600 text-white shadow-xl shadow-rose-600/30 transition-all hover:bg-rose-500 active:scale-90"
        >
          <PhoneOff className="h-7 w-7" />
        </button>

        {!hasLocalVideo && (
          <div
            title="Audio routed to your browser/device default output"
            className="flex h-14 w-14 md:h-16 md:w-16 items-center justify-center rounded-full bg-slate-800/80 text-slate-300 border border-slate-700"
          >
            <Volume2 className="h-6 w-6" />
          </div>
        )}
      </div>
    </div>
  );
};
