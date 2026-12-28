'use client';

import React from 'react';
import { Phone, PhoneOff, Video, User } from 'lucide-react';

interface IncomingCallModalProps {
  callerUsername: string;
  callerDisplayName: string;
  callType: 'audio' | 'video';
  onAccept: (audioOnly?: boolean) => void;
  onReject: () => void;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({
  callerUsername,
  callerDisplayName,
  callType,
  onAccept,
  onReject,
}) => {
  const isVideo = callType === 'video';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="relative w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-8 text-center shadow-2xl">
        <div className="relative mx-auto mb-6 flex h-28 w-28 items-center justify-center">
          <div
            className={`absolute inset-0 rounded-full animate-ring-pulse ${
              isVideo ? 'bg-sky-500/20' : 'bg-emerald-500/20'
            }`}
          />
          <div
            className={`relative flex h-24 w-24 items-center justify-center rounded-full bg-slate-800 border-2 ${
              isVideo ? 'border-sky-500 text-sky-400' : 'border-emerald-500 text-emerald-400'
            }`}
          >
            <User className="h-12 w-12" />
          </div>
        </div>

        <h3 className="text-2xl font-bold text-white mb-1">
          {callerDisplayName || callerUsername}
        </h3>
        <p className={`text-sm font-medium mb-2 ${isVideo ? 'text-sky-400' : 'text-emerald-400'}`}>
          @{callerUsername}
        </p>
        <p className="text-xs text-slate-400 mb-8 uppercase tracking-wider font-semibold flex items-center justify-center gap-1.5">
          {isVideo ? <Video className="h-3.5 w-3.5 text-sky-400" /> : <Phone className="h-3.5 w-3.5 text-emerald-400" />}
          <span>{isVideo ? 'Incoming WebRTC Video Call' : 'Incoming WebRTC Audio Call'}</span>
        </p>

        <div className="flex items-center justify-around gap-4">
          <button
            onClick={onReject}
            aria-label="Decline Call"
            className="group flex flex-col items-center gap-2"
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/30 transition-all active:scale-90 group-hover:bg-rose-500">
              <PhoneOff className="h-7 w-7" />
            </div>
            <span className="text-xs font-medium text-slate-400">Decline</span>
          </button>

          {isVideo && (
            <button
              onClick={() => onAccept(true)}
              aria-label="Accept Audio Only"
              className="group flex flex-col items-center gap-2"
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-800 border border-slate-700 text-emerald-400 transition-all active:scale-90 group-hover:bg-slate-700">
                <Phone className="h-6 w-6" />
              </div>
              <span className="text-xs font-medium text-slate-300">Audio</span>
            </button>
          )}

          <button
            onClick={() => onAccept(false)}
            aria-label="Accept Call"
            className="group flex flex-col items-center gap-2"
          >
            <div
              className={`flex h-16 w-16 items-center justify-center rounded-full text-white shadow-lg transition-all active:scale-90 animate-bounce ${
                isVideo
                  ? 'bg-sky-500 shadow-sky-500/30 group-hover:bg-sky-400'
                  : 'bg-emerald-500 shadow-emerald-500/30 group-hover:bg-emerald-400'
              }`}
            >
              {isVideo ? <Video className="h-7 w-7" /> : <Phone className="h-7 w-7" />}
            </div>
            <span className={`text-xs font-semibold ${isVideo ? 'text-sky-400' : 'text-emerald-400'}`}>
              {isVideo ? 'Video' : 'Accept'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
