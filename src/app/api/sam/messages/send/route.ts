import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../../lib/db';
const { authenticateSamRequest, logSamAudit } = require('../../../../../../server/samAuth');
const { checkRateLimit } = require('../../../../../../server/rateLimit');

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, { allowUserJwt: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limit = checkRateLimit(`sam_send:${auth.ownerUsername}`, 20, 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const targetUsername = String(body?.to || body?.targetUsername || '').toLowerCase().trim();
    const text = typeof body?.body === 'string' ? body.body.trim() : '';
    const approvalId = typeof body?.approvalId === 'string' ? body.approvalId.trim() : '';

    if (!targetUsername || targetUsername === auth.ownerUsername) {
      return NextResponse.json({ error: 'Valid recipient username is required' }, { status: 400 });
    }
    if (!text || text.length > 4000) {
      return NextResponse.json({ error: 'Message body must be 1-4000 characters' }, { status: 400 });
    }

    const recipient = await dbStore.getUser(targetUsername);
    if (!recipient) {
      return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
    }
    const blocked = await dbStore.isBlockedEitherWay(auth.ownerUsername, targetUsername);
    if (blocked) {
      return NextResponse.json({ error: 'Recipient is blocked or unavailable' }, { status: 403 });
    }

    // No approvalId -> NEVER send silently! Queue approval request for explicit user confirmation.
    if (!approvalId) {
      if (auth.mode === 'sam_token' && !auth.tokenRecord.scopes.includes('messages:request')) {
        return NextResponse.json(
          { error: 'SAM token missing scope: messages:request' },
          { status: 403 }
        );
      }
      const approval = await dbStore.createSamApproval({
        ownerUsername: auth.ownerUsername,
        tokenId: auth.tokenRecord?.id || null,
        action: 'send_message',
        targetUsername,
        payload: { body: text },
        ttlSeconds: 300,
      });
      await logSamAudit(dbStore, auth, 'messages.send_requested', targetUsername, 'pending', {
        approvalId: approval.id,
      });
      const signaling = (globalThis as any).__voipifySignaling;
      if (signaling) {
        signaling.emitToUser(auth.ownerUsername, { type: 'sam_approval_request', approval });
      }
      return NextResponse.json(
        {
          status: 'approval_required',
          message: 'Explicit user approval is required in Voipify before sending this message.',
          approval,
        },
        { status: 202 }
      );
    }

    if (auth.mode === 'sam_token' && !auth.tokenRecord.scopes.includes('messages:send_approved')) {
      return NextResponse.json(
        { error: 'SAM token missing scope: messages:send_approved' },
        { status: 403 }
      );
    }

    const consumed = await dbStore.consumeSamApproval(
      approvalId,
      auth.ownerUsername,
      'send_message',
      targetUsername,
      { body: text }
    );
    if (!consumed) {
      await logSamAudit(dbStore, auth, 'messages.send_denied', targetUsername, 'denied', {
        approvalId,
      });
      return NextResponse.json(
        { error: 'Approval not found, not approved, expired, already used, or payload mismatch' },
        { status: 403 }
      );
    }

    const signaling = (globalThis as any).__voipifySignaling;
    const recipientOnline = signaling ? signaling.isUserOnline(targetUsername) : false;
    const nowIso = new Date().toISOString();

    const saved = await dbStore.addMessage({
      sender: auth.ownerUsername,
      recipient: targetUsername,
      body: text,
      messageType: 'text',
      status: recipientOnline ? 'delivered' : 'sent',
      deliveredAt: recipientOnline ? nowIso : null,
      clientMsgId: `sam_${approvalId}`,
    });

    if (signaling) {
      signaling.emitToUser(auth.ownerUsername, {
        type: 'message_ack',
        clientMsgId: `sam_${approvalId}`,
        duplicate: saved.duplicate,
        message: saved.message,
      });
      if (!saved.duplicate && recipientOnline) {
        signaling.emitToUser(targetUsername, { type: 'message_new', message: saved.message });
      }
    }

    await logSamAudit(dbStore, auth, 'messages.sent', targetUsername, 'ok', {
      approvalId,
      messageId: saved.message.id,
    });

    return NextResponse.json({ status: 'sent', message: saved.message }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to send message' }, { status: 500 });
  }
}
