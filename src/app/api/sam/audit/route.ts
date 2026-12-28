import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
const { authenticateSamRequest } = require('../../../../../server/samAuth');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateSamRequest(req, dbStore, {
    requiredScope: 'audit:read',
    allowUserJwt: true,
  });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
  const logs = await dbStore.listSamAuditLogs(auth.ownerUsername, limit);
  return NextResponse.json({ logs });
}
