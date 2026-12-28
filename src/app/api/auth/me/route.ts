import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../lib/auth';
import { dbStore } from '../../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { user } = auth;
  return NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl || null,
      bio: user.bio || '',
      lastSeenAt: user.lastSeenAt || null,
      createdAt: user.createdAt,
    },
  });
}
