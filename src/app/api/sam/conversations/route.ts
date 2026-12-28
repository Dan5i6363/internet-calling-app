import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
const { authenticateSamRequest } = require('../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'messages:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const conversations = await dbStore.getConversations(auth.ownerUsername);
  return NextResponse.json({ conversations });
}
