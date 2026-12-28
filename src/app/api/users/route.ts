import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const query = url.searchParams.get('q') || '';
  const [users, blocks] = await Promise.all([
    dbStore.searchUsers(query, auth.user.username),
    dbStore.getBlocks(auth.user.username),
  ]);
  const blockedSet = new Set(blocks.map((b: any) => b.username));

  return NextResponse.json({
    users: users.map((u: any) => ({
      ...u,
      isBlocked: blockedSet.has(u.username),
    })),
  });
}
