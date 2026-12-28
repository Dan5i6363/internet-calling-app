import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../../lib/auth';
import { dbStore } from '../../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const history = await dbStore.getCallHistory(auth.user.username);
  return NextResponse.json({ history });
}
