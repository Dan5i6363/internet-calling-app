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

  const limit = checkRateLimit(`sam_call:${auth.ownerUsername}`, 10, 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const targetUsername = String(body?.targetUsername || body?.to || '').toLowerCase().trim();
    const callType = body?.callType === 'video' ? 'video' : 'audio';
    const approvalId = typeof body?.approvalId === 'string' ? body.approvalId.trim() : '';

    if (!targetUsername || targetUsername === auth.ownerUsername) {
      return NextResponse.json({ error: 'Valid targetUsername is required' }, { status: 400 });
    }
    const targetUser = await dbStore.getUser(targetUsername);
    if (!targetUser) {
      return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
    }
    const blocked = await dbStore.isBlockedEitherWay(auth.ownerUsername, targetUsername);
    if (blocked) {
      return NextResponse.json({ error: 'Target user is blocked or unavailable' }, { status: 403 });
    }

    if (!approvalId) {
      if (auth.mode === 'sam_token' && !auth.tokenRecord.scopes.includes('calls:request')) {
        return NextResponse.json(
          { error: 'SAM token missing scope: calls:request' },
          { status: 403 }
        );
      }
      const approval = await dbStore.createSamApproval({
        ownerUsername: auth.ownerUsername,
        tokenId: auth.tokenRecord?.id || null,
        action: 'initiate_call',
        targetUsername,
        payload: { callType },
        ttlSeconds: 300,
      });
      await logSamAudit(dbStore, auth, 'calls.initiate_requested', targetUsername, 'pending', {
        approvalId: approval.id,
        callType,
      });
      const signaling = (globalThis as any).__voipifySignaling;
      if (signaling) {
        signaling.emitToUser(auth.ownerUsername, { type: 'sam_approval_request', approval });
      }
      return NextResponse.json(
        {
          status: 'approval_required',
          message: 'Explicit user approval is required in Voipify before initiating a call.',
          approval,
        },
        { status: 202 }
      );
    }

    if (auth.mode === 'sam_token' && !auth.tokenRecord.scopes.includes('calls:initiate_approved')) {
      return NextResponse.json(
        { error: 'SAM token missing scope: calls:initiate_approved' },
        { status: 403 }
      );
    }

    const consumed = await dbStore.consumeSamApproval(
      approvalId,
      auth.ownerUsername,
      'initiate_call',
      targetUsername,
      { callType }
    );
    if (!consumed) {
      await logSamAudit(dbStore, auth, 'calls.initiate_denied', targetUsername, 'denied', {
        approvalId,
      });
      return NextResponse.json(
        { error: 'Approval not found, not approved, expired, already used, or payload mismatch' },
        { status: 403 }
      );
    }

    const signaling = (globalThis as any).__voipifySignaling;
    const ownerOnline = signaling ? signaling.isUserOnline(auth.ownerUsername) : false;
    const targetOnline = signaling ? signaling.isUserOnline(targetUsername) : false;

    if (!ownerOnline) {
      await logSamAudit(dbStore, auth, 'calls.initiate_failed', targetUsername, 'owner_offline', {
        approvalId,
      });
      return NextResponse.json(
        { error: 'Your Voipify browser/app tab must be open to place WebRTC media calls.' },
        { status: 409 }
      );
    }

    // Dispatch call launch instruction to owner's live Voipify browser client
    // so genuine WebRTC microphone/camera capture runs in the user's browser.
    signaling.emitToUser(auth.ownerUsername, {
      type: 'sam_initiate_call',
      approvalId,
      targetUsername,
      callType,
    });

    await logSamAudit(dbStore, auth, 'calls.dispatched', targetUsername, 'ok', {
      approvalId,
      callType,
      targetOnline,
    });

    return NextResponse.json({
      status: 'dispatched_to_client',
      targetUsername,
      callType,
      targetOnline,
      approvalId,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to initiate call' }, { status: 500 });
  }
}
