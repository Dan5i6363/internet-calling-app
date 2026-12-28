import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const conversations = await dbStore.getConversations(auth.user.username);
  const signaling = (globalThis as any).__voipifySignaling;
  const enriched = conversations.map((c: any) => ({
    ...c,
    peerOnline: signaling ? signaling.isUserOnline(c.peerUsername) : false,
    peerCallState: signaling ? signaling.getUserCallState(c.peerUsername) : 'idle',
  }));

  return NextResponse.json({ conversations: enriched });
}
