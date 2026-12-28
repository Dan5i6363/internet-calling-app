'use client';

import React from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  PhoneOff,
  Phone,
  Video,
  Clock,
} from 'lucide-react';
import { CallRecord } from '../lib/db';

interface CallHistoryTabProps {
  currentUsername: string;
  history: CallRecord[];
  onCallUser: (username: string, callType?: 'audio' | 'video') => void;
  isCallingDisabled: boolean;
}

export const CallHistoryTab: React.FC<CallHistoryTabProps> = ({
  currentUsername,
  history,
  onCallUser,
  isCallingDisabled,
}) => {
  const formatDuration = (secs: number) => {
    if (!secs) return '0s';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    if (m === 0) return `${s}s`;
    return `${m}m ${s}s`;
  };

  const formatDate = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return (
        d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) +
        ', ' +
        d.toLocaleDateString([], { month: 'short', day: 'numeric' })
      );
    } catch {
      return isoString;
    }
  };

  return (
    <div className="flex flex-col h-full space-y-3 p-4 max-w-3xl mx-auto w-full overflow-hidden">
      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">
        <span>Call History</span>
        <span>{history.length} total</span>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2 pr-1">
        {history.length === 0 ? (
          <div className="text-center py-16 text-slate-500 dark:text-slate-400 text-sm">
            <Clock className="h-8 w-8 mx-auto mb-2 opacity-40" />
            No call history yet. Start an audio or video call!
          </div>
        ) : (
          history.map((call) => {
            const isCaller = call.caller.toLowerCase() === currentUsername.toLowerCase();
            const peer = isCaller ? call.callee : call.caller;
            const isVideo = call.callType === 'video';

            let icon = <PhoneOutgoing className="h-4 w-4 text-emerald-500" />;
            let statusLabel = isVideo ? 'Outgoing Video' : 'Outgoing Audio';
            let statusColor = 'text-slate-500 dark:text-slate-400';

            if (!isCaller) {
              if (call.status === 'completed') {
                icon = <PhoneIncoming className="h-4 w-4 text-emerald-500" />;
                statusLabel = isVideo ? 'Incoming Video' : 'Incoming Audio';
              } else if (call.status === 'rejected') {
                icon = <PhoneOff className="h-4 w-4 text-rose-500" />;
                statusLabel = 'Declined';
                statusColor = 'text-rose-500';
              } else {
                icon = <PhoneMissed className="h-4 w-4 text-rose-500" />;
                statusLabel = 'Missed Call';
                statusColor = 'text-rose-500';
              }
            } else {
              if (call.status === 'missed') {
                icon = <PhoneOff className="h-4 w-4 text-slate-400" />;
                statusLabel = 'Unanswered';
              } else if (call.status === 'rejected') {
                icon = <PhoneOff className="h-4 w-4 text-rose-500" />;
                statusLabel = 'Declined';
                statusColor = 'text-rose-500';
              } else if (call.status === 'busy') {
                icon = <PhoneOff className="h-4 w-4 text-amber-500" />;
                statusLabel = 'Busy';
                statusColor = 'text-amber-500';
              } else if (call.status === 'failed') {
                icon = <PhoneOff className="h-4 w-4 text-rose-500" />;
                statusLabel = call.endReason === 'user_offline' ? 'Offline' : 'Failed';
                statusColor = 'text-rose-500';
              }
            }

            return (
              <div
                key={call.id}
                className="flex items-center justify-between p-3.5 rounded-2xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/30 transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    {icon}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        @{peer}
                      </h4>
                      {isVideo && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold">
                          Video
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={statusColor}>{statusLabel}</span>
                      {call.durationSeconds > 0 && (
                        <>
                          <span className="text-slate-400">•</span>
                          <span className="text-slate-700 dark:text-slate-300 font-mono">
                            {formatDuration(call.durationSeconds)}
                          </span>
                        </>
                      )}
                      {call.endReason === 'media_not_established' && (
                        <>
                          <span className="text-slate-400">•</span>
                          <span className="text-amber-500">No media</span>
                        </>
                      )}
                      <span className="text-slate-400">•</span>
                      <span className="text-slate-500 dark:text-slate-400">{formatDate(call.startedAt)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    disabled={isCallingDisabled}
                    onClick={() => onCallUser(peer, 'audio')}
                    aria-label={`Audio call back ${peer}`}
                    className="h-9 w-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-500 transition-colors flex items-center justify-center disabled:opacity-40"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    disabled={isCallingDisabled}
                    onClick={() => onCallUser(peer, 'video')}
                    aria-label={`Video call back ${peer}`}
                    className="h-9 w-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors flex items-center justify-center disabled:opacity-40"
                  >
                    <Video className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
