import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../../lib/db';
const { authenticateSamRequest } = require('../../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'status:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const signaling = (globalThis as any).__voipifySignaling;
  const recentCalls = await dbStore.getCallHistory(auth.ownerUsername);

  return NextResponse.json({
    callState: signaling ? signaling.getUserCallState(auth.ownerUsername) : 'idle',
    activeCall: signaling ? signaling.getActiveCallForUser(auth.ownerUsername) : null,
    recentCalls: recentCalls.slice(0, 15),
    recentFailures: recentCalls.filter((c: any) => c.status === 'failed').slice(0, 10),
  });
}
