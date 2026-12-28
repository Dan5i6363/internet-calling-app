import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const blocks = await dbStore.getBlocks(auth.user.username);
  return NextResponse.json({ blocks });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = await req.json();
    const target = String(body.username || '').trim().toLowerCase();
    if (!target || target === auth.user.username) {
      return NextResponse.json({ error: 'Valid username is required' }, { status: 400 });
    }
    await dbStore.blockUser(auth.user.username, target);
    const blocks = await dbStore.getBlocks(auth.user.username);
    return NextResponse.json({ blocks }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to block user' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const url = new URL(req.url);
  const target = (url.searchParams.get('username') || '').trim().toLowerCase();
  if (!target) {
    return NextResponse.json({ error: 'username query param is required' }, { status: 400 });
  }
  await dbStore.unblockUser(auth.user.username, target);
  return NextResponse.json({ success: true });
}
