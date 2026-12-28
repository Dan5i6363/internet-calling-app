import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../../../lib/db';
const { authenticateSamRequest, logSamAudit } = require('../../../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ username: string }> }
) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'messages:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { username } = await context.params;
  const peer = String(username || '').toLowerCase().trim();
  const convId = dbStore.makeConversationId(auth.ownerUsername, peer);
  const url = new URL(req.url);
  const before = url.searchParams.get('before');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 100);

  const page = await dbStore.getMessages(convId, { before, limit });
  // Strip raw base64 image payloads from AI context to minimize egress & tokens
  const safeMessages = page.messages.map((m: any) => ({
    ...m,
    attachment: m.attachment
      ? { name: m.attachment.name, mime: m.attachment.mime, size: m.attachment.size }
      : null,
  }));

  await logSamAudit(dbStore, auth, 'messages.read', peer, 'ok', { count: safeMessages.length });
  return NextResponse.json({
    conversationId: convId,
    peer,
    messages: safeMessages,
    hasMore: page.hasMore,
    nextBefore: page.nextBefore,
  });
}
