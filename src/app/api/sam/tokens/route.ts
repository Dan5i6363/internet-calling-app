import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest, generateApiToken, hashToken } from '../../../../lib/auth';
import { dbStore } from '../../../../lib/db';
const { ALL_SAM_SCOPES, sanitizeScopes, logSamAudit } = require('../../../../../server/samAuth');
const { getClientIp } = require('../../../../../server/rateLimit');

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'User session required (SAM tokens cannot manage tokens)' }, { status: 401 });
  }
  const tokens = await dbStore.listSamTokens(auth.user.username);
  return NextResponse.json({ tokens, availableScopes: ALL_SAM_SCOPES });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'User session required' }, { status: 401 });
  }
  try {
    const body = await req.json();
    const name = typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 64)
      : 'SAM Local Assistant';
    const scopes = sanitizeScopes(body?.scopes);
    if (scopes.length === 0) {
      return NextResponse.json({ error: 'At least one valid scope is required' }, { status: 400 });
    }

    const plainToken = generateApiToken('vsam_');
    const tokenHash = hashToken(plainToken);
    const created = await dbStore.createSamToken({
      ownerUsername: auth.user.username,
      name,
      tokenHash,
      scopes,
    });

    await logSamAudit(
      dbStore,
      { ownerUsername: auth.user.username, tokenRecord: created, ip: getClientIp(req) },
      'token.create',
      created.id,
      'ok',
      { name, scopes }
    );

    return NextResponse.json(
      {
        token: plainToken, // Shown once only; never persisted in plaintext
        record: created,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to create token' }, { status: 500 });
  }
}
