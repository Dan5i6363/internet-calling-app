import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../../lib/auth';
import { dbStore } from '../../../../../lib/db';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ peer: string }> }
) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { peer } = await context.params;
  const cleanPeer = String(peer || '').toLowerCase().trim();
  if (!cleanPeer || cleanPeer === auth.user.username) {
    return NextResponse.json({ error: 'Valid peer username is required' }, { status: 400 });
  }

  const convId = dbStore.makeConversationId(auth.user.username, cleanPeer);
  const res = await dbStore.markConversationRead(convId, auth.user.username);

  const signaling = (globalThis as any).__voipifySignaling;
  if (signaling && res.messageIds.length > 0) {
    for (const sender of res.senders) {
      signaling.emitToUser(sender, {
        type: 'message_read',
        conversationId: convId,
        by: auth.user.username,
        messageIds: res.messageIds,
        readAt: res.readAt,
      });
    }
  }

  return NextResponse.json({
    conversationId: convId,
    markedCount: res.messageIds.length,
    readAt: res.readAt,
  });
}
