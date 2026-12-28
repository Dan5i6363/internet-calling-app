import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
const { authenticateSamRequest, logSamAudit } = require('../../../../../server/samAuth');
const { checkRateLimit } = require('../../../../../server/rateLimit');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, { allowUserJwt: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const url = new URL(req.url);
  const status = url.searchParams.get('status') || null;
  const approvals = await dbStore.listSamApprovals(auth.ownerUsername, status);
  return NextResponse.json({ approvals });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, { allowUserJwt: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limit = checkRateLimit(`sam_approval:${auth.ownerUsername}`, 20, 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const action = body?.action;
    const targetUsername = String(body?.targetUsername || '').toLowerCase().trim();

    if (action !== 'send_message' && action !== 'initiate_call') {
      return NextResponse.json({ error: 'action must be send_message or initiate_call' }, { status: 400 });
    }

    if (auth.mode === 'sam_token') {
      const neededScope = action === 'send_message' ? 'messages:request' : 'calls:request';
      if (!auth.tokenRecord.scopes.includes(neededScope)) {
        return NextResponse.json(
          { error: `SAM token missing required scope: ${neededScope}` },
          { status: 403 }
        );
      }
    }

    if (!targetUsername || targetUsername === auth.ownerUsername) {
      return NextResponse.json({ error: 'Valid targetUsername is required' }, { status: 400 });
    }

    const targetUser = await dbStore.getUser(targetUsername);
    if (!targetUser) {
      return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
    }

    const blocked = await dbStore.isBlockedEitherWay(auth.ownerUsername, targetUsername);
    if (blocked) {
      return NextResponse.json({ error: 'Cannot target blocked user' }, { status: 403 });
    }

    let payload: Record<string, any> = {};
    if (action === 'send_message') {
      const text = typeof body?.body === 'string' ? body.body.trim() : '';
      if (!text || text.length > 4000) {
        return NextResponse.json({ error: 'Message body must be 1-4000 characters' }, { status: 400 });
      }
      payload = { body: text };
    } else {
      const callType = body?.callType === 'video' ? 'video' : 'audio';
      payload = { callType };
    }

    const approval = await dbStore.createSamApproval({
      ownerUsername: auth.ownerUsername,
      tokenId: auth.tokenRecord?.id || null,
      action,
      targetUsername,
      payload,
      ttlSeconds: 300,
    });

    await logSamAudit(dbStore, auth, 'approval.request', targetUsername, 'pending', {
      approvalId: approval.id,
      action,
    });

    const signaling = (globalThis as any).__voipifySignaling;
    if (signaling) {
      signaling.emitToUser(auth.ownerUsername, {
        type: 'sam_approval_request',
        approval,
      });
    }

    return NextResponse.json({ status: 'approval_required', approval }, { status: 202 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to create approval request' }, { status: 500 });
  }
}
