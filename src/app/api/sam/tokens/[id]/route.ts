import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../../lib/auth';
import { dbStore } from '../../../../../lib/db';
const { logSamAudit } = require('../../../../../../server/samAuth');
const { getClientIp } = require('../../../../../../server/rateLimit');

export const dynamic = 'force-dynamic';

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'User session required' }, { status: 401 });
  }
  const { id } = await context.params;
  const revoked = await dbStore.revokeSamToken(auth.user.username, id);
  if (!revoked) {
    return NextResponse.json({ error: 'Token not found or already revoked' }, { status: 404 });
  }
  await logSamAudit(
    dbStore,
    { ownerUsername: auth.user.username, tokenRecord: { id }, ip: getClientIp(req) },
    'token.revoke',
    id,
    'ok'
  );
  return NextResponse.json({ revoked });
}
