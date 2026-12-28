import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../lib/auth';
import { dbStore } from '../../../../lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const since = url.searchParams.get('since');
  const messages = await dbStore.getMessagesSince(auth.user.username, since);

  return NextResponse.json({
    messages,
    syncedAt: new Date().toISOString(),
  });
}
