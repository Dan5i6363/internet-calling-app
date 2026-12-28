import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../../lib/auth';
import { dbStore } from '../../../../../lib/db';
const { checkRateLimit } = require('../../../../../../server/rateLimit');
const { validateImageDataUrl, sanitizeFileName } = require('../../../../../../server/mediaValidation');

export const dynamic = 'force-dynamic';

const MAX_MESSAGE_BODY = 4000;

export async function GET(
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

  const peerUser = await dbStore.getUser(cleanPeer);
  if (!peerUser) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  const url = new URL(req.url);
  const before = url.searchParams.get('before');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100);

  const convId = dbStore.makeConversationId(auth.user.username, cleanPeer);
  const page = await dbStore.getMessages(convId, { before, limit });
  const isBlocked = await dbStore.isBlockedEitherWay(auth.user.username, cleanPeer);

  return NextResponse.json({
    conversationId: convId,
    peer: {
      username: peerUser.username,
      displayName: peerUser.displayName,
      avatarUrl: peerUser.avatarUrl || null,
      lastSeenAt: peerUser.lastSeenAt || null,
    },
    isBlocked,
    ...page,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ peer: string }> }
) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const limit = checkRateLimit(`api_msg:${auth.user.username}`, 60, 10000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  const { peer } = await context.params;
  const cleanPeer = String(peer || '').toLowerCase().trim();
  if (!cleanPeer || cleanPeer === auth.user.username) {
    return NextResponse.json({ error: 'Valid peer username is required' }, { status: 400 });
  }

  const peerUser = await dbStore.getUser(cleanPeer);
  if (!peerUser) {
    return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
  }

  const blocked = await dbStore.isBlockedEitherWay(auth.user.username, cleanPeer);
  if (blocked) {
    return NextResponse.json({ error: 'Unable to message this user' }, { status: 403 });
  }

  try {
    const bodyJson = await req.json();
    const textBody = typeof bodyJson.body === 'string' ? bodyJson.body.trim() : '';
    const clientMsgId =
      typeof bodyJson.clientMsgId === 'string' ? bodyJson.clientMsgId.slice(0, 64) : null;

    if (textBody.length > MAX_MESSAGE_BODY) {
      return NextResponse.json(
        { error: `Message exceeds ${MAX_MESSAGE_BODY} characters` },
        { status: 400 }
      );
    }

    let attachment = null;
    let messageType: 'text' | 'image' = 'text';
    if (bodyJson.attachment && bodyJson.attachment.dataUrl) {
      const checked = validateImageDataUrl(bodyJson.attachment.dataUrl);
      if (!checked.valid) {
        return NextResponse.json({ error: checked.error }, { status: 400 });
      }
      messageType = 'image';
      attachment = {
        name: sanitizeFileName(bodyJson.attachment.name),
        mime: checked.mime,
        size: checked.size,
        dataUrl: checked.dataUrl,
      };
    }

    if (!textBody && !attachment) {
      return NextResponse.json({ error: 'Message cannot be empty' }, { status: 400 });
    }

    const signaling = (globalThis as any).__voipifySignaling;
    const recipientOnline = signaling ? signaling.isUserOnline(cleanPeer) : false;
    const nowIso = new Date().toISOString();

    const saved = await dbStore.addMessage({
      sender: auth.user.username,
      recipient: cleanPeer,
      body: textBody,
      messageType,
      attachment,
      status: recipientOnline ? 'delivered' : 'sent',
      deliveredAt: recipientOnline ? nowIso : null,
      clientMsgId,
    });

    if (signaling) {
      signaling.emitToUser(auth.user.username, {
        type: 'message_ack',
        clientMsgId,
        duplicate: saved.duplicate,
        message: saved.message,
      });
      if (!saved.duplicate) {
        if (recipientOnline) {
          signaling.emitToUser(cleanPeer, { type: 'message_new', message: saved.message });
          signaling.emitToUser(auth.user.username, {
            type: 'message_delivered',
            messageId: saved.message.id,
            conversationId: saved.message.conversationId,
            deliveredAt: saved.message.deliveredAt || nowIso,
          });
        }
        signaling.emitToSam(cleanPeer, 'message_received', {
          messageId: saved.message.id,
          conversationId: saved.message.conversationId,
          from: auth.user.username,
          messageType: saved.message.messageType,
          bodyPreview: saved.message.body.slice(0, 200),
          hasAttachment: Boolean(saved.message.attachment),
          createdAt: saved.message.createdAt,
        });
      }
    }

    return NextResponse.json(
      { message: saved.message, duplicate: saved.duplicate },
      { status: saved.duplicate ? 200 : 201 }
    );
  } catch (err: any) {
    console.error('Send message error:', err);
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}
