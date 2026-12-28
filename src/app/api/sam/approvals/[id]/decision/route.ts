import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../../../lib/auth';
import { dbStore } from '../../../../../../lib/db';
const { logSamAudit } = require('../../../../../../../server/samAuth');
const { getClientIp } = require('../../../../../../../server/rateLimit');

export const dynamic = 'force-dynamic';

/**
 * Explicit human-in-the-loop approval endpoint.
 * Strictly requires a user JWT — SAM API tokens are ALWAYS rejected (403).
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer vsam_')) {
    return NextResponse.json(
      { error: 'SAM tokens cannot approve or deny their own requests' },
      { status: 403 }
    );
  }

  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'User session required' }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await req.json();
  const decision = body?.decision;
  if (decision !== 'approved' && decision !== 'denied') {
    return NextResponse.json({ error: 'decision must be approved or denied' }, { status: 400 });
  }

  const resolved = await dbStore.resolveSamApproval(auth.user.username, id, decision);
  if (!resolved) {
    return NextResponse.json({ error: 'Approval request not found, resolved, or expired' }, { status: 404 });
  }

  await logSamAudit(
    dbStore,
    { ownerUsername: auth.user.username, tokenRecord: resolved.tokenId ? { id: resolved.tokenId } : null, ip: getClientIp(req) },
    `approval.${decision}`,
    resolved.targetUsername,
    decision,
    { approvalId: resolved.id, action: resolved.action }
  );

  const signaling = (globalThis as any).__voipifySignaling;
  if (signaling) {
    signaling.emitToSam(auth.user.username, 'approval_resolved', {
      approvalId: resolved.id,
      action: resolved.action,
      targetUsername: resolved.targetUsername,
      status: resolved.status,
    });
  }

  return NextResponse.json({ approval: resolved });
}
