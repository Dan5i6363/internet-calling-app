import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
const { authenticateSamRequest, logSamAudit } = require('../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'contacts:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const [contacts, blocks] = await Promise.all([
    dbStore.getContacts(auth.ownerUsername),
    dbStore.getBlocks(auth.ownerUsername),
  ]);
  const blockedSet = new Set(blocks.map((b: any) => b.username));
  const signaling = (globalThis as any).__voipifySignaling;

  // Exclude blocked users from SAM's permitted contacts view
  const permitted = [];
  for (const c of contacts) {
    if (blockedSet.has(c.username)) continue;
    const blockedByPeer = await dbStore.isBlockedEitherWay(auth.ownerUsername, c.username);
    if (blockedByPeer) continue;
    permitted.push({
      username: c.username,
      displayName: c.displayName,
      nickname: c.nickname || null,
      online: signaling ? signaling.isUserOnline(c.username) : false,
      callState: signaling ? signaling.getUserCallState(c.username) : 'idle',
      lastSeenAt: c.lastSeenAt || null,
    });
  }

  await logSamAudit(dbStore, auth, 'contacts.list', null, 'ok', { count: permitted.length });
  return NextResponse.json({ contacts: permitted });
}
