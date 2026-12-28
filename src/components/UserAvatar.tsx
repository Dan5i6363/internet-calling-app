'use client';

import React from 'react';

interface UserAvatarProps {
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
  online?: boolean;
  busy?: boolean;
  showPresence?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const SIZE_CLASSES: Record<string, string> = {
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-14 w-14 text-lg',
  xl: 'h-24 w-24 text-3xl',
};

const DOT_CLASSES: Record<string, string> = {
  sm: 'h-2.5 w-2.5',
  md: 'h-3 w-3',
  lg: 'h-3.5 w-3.5',
  xl: 'h-5 w-5',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  displayName,
  username,
  avatarUrl,
  online = false,
  busy = false,
  showPresence = false,
  size = 'md',
}) => {
  const label = (displayName || username || '?').trim();
  const initial = label.charAt(0).toUpperCase();

  return (
    <div className="relative shrink-0">
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={label}
          className={`${SIZE_CLASSES[size]} rounded-full object-cover border border-slate-300 dark:border-slate-700 bg-slate-200 dark:bg-slate-800`}
        />
      ) : (
        <div
          className={`${SIZE_CLASSES[size]} rounded-full bg-emerald-500/15 dark:bg-slate-800 border border-emerald-500/30 dark:border-slate-700 flex items-center justify-center font-bold text-emerald-700 dark:text-emerald-300`}
        >
          {initial}
        </div>
      )}
      {showPresence && (
        <span
          className={`absolute bottom-0 right-0 ${DOT_CLASSES[size]} rounded-full border-2 border-white dark:border-slate-900 ${
            online ? (busy ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-400 dark:bg-slate-600'
          }`}
          title={online ? (busy ? 'On call' : 'Online') : 'Offline'}
        />
      )}
    </div>
  );
};
