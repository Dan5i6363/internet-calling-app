import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../../../lib/db';
const { authenticateSamRequest } = require('../../../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ username: string }> }
) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'contacts:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { username } = await context.params;
  const target = String(username || '').toLowerCase().trim();
  const contacts = await dbStore.getContacts(auth.ownerUsername);
  const isContact = contacts.some((c: any) => c.username === target);
  if (!isContact) {
    return NextResponse.json({ error: 'Contact not in permitted contacts list' }, { status: 403 });
  }
  const blocked = await dbStore.isBlockedEitherWay(auth.ownerUsername, target);
  if (blocked) {
    return NextResponse.json({ error: 'Contact unavailable' }, { status: 403 });
  }

  const targetUser = await dbStore.getUser(target);
  const signaling = (globalThis as any).__voipifySignaling;
  return NextResponse.json({
    username: target,
    online: signaling ? signaling.isUserOnline(target) : false,
    callState: signaling ? signaling.getUserCallState(target) : 'idle',
    lastSeenAt: targetUser?.lastSeenAt || null,
  });
}
