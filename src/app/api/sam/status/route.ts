import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
const { authenticateSamRequest } = require('../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'status:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const dbHealth = await dbStore.checkHealth();
  const signaling = (globalThis as any).__voipifySignaling;
  const unreadCount = await dbStore.getUnreadCount(auth.ownerUsername);
  const pendingApprovals = await dbStore.listSamApprovals(auth.ownerUsername, 'pending');

  return NextResponse.json({
    connected: true,
    ownerUsername: auth.ownerUsername,
    ownerOnline: signaling ? signaling.isUserOnline(auth.ownerUsername) : false,
    callState: signaling ? signaling.getUserCallState(auth.ownerUsername) : 'idle',
    activeCall: signaling ? signaling.getActiveCallForUser(auth.ownerUsername) : null,
    unreadCount,
    pendingApprovalCount: pendingApprovals.length,
    database: { type: dbHealth.type, connected: dbHealth.connected, persistent: dbHealth.persistent },
    timestamp: new Date().toISOString(),
  });
}
