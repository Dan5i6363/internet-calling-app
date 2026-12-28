import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const stunServersRaw =
    process.env.NEXT_PUBLIC_STUN_SERVERS ||
    'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302,stun:stun.cloudflare.com:3478';

  const iceServers: RTCIceServer[] = [
    {
      urls: stunServersRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    },
  ];

  let turnConfigured = false;
  let turnMode: 'none' | 'static' | 'ephemeral-hmac' = 'none';

  if (process.env.TURN_URLS) {
    const turnUrls = process.env.TURN_URLS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (turnUrls.length > 0) {
      if (process.env.TURN_STATIC_AUTH_SECRET) {
        // Coturn RFC 5766 REST API ephemeral time-limited credentials (1 hour TTL)
        const ttl = 3600;
        const expiry = Math.floor(Date.now() / 1000) + ttl;
        const username = `${expiry}:${auth.user.username}`;
        const credential = crypto
          .createHmac('sha1', process.env.TURN_STATIC_AUTH_SECRET)
          .update(username)
          .digest('base64');

        iceServers.push({ urls: turnUrls, username, credential });
        turnConfigured = true;
        turnMode = 'ephemeral-hmac';
      } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
        iceServers.push({
          urls: turnUrls,
          username: process.env.TURN_USERNAME,
          credential: process.env.TURN_CREDENTIAL,
        });
        turnConfigured = true;
        turnMode = 'static';
      }
    }
  }

  return NextResponse.json({
    iceServers,
    turnConfigured,
    turnMode,
  });
}
