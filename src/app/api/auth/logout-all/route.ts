import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest, createToken } from '../../../../lib/auth';
import { dbStore } from '../../../../lib/db';

export async function POST(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const nextVersion = await dbStore.incrementTokenVersion(auth.user.username);
  // Issue a fresh replacement token for the current device so the user stays signed in here.
  const token = createToken({
    id: auth.user.id,
    username: auth.user.username,
    displayName: auth.user.displayName,
    tv: nextVersion,
  });

  return NextResponse.json({
    revokedPreviousSessions: true,
    token,
  });
}
