import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const contacts = await dbStore.getContacts(auth.user.username);
  return NextResponse.json({ contacts });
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
      return NextResponse.json({ error: 'Valid contact username is required' }, { status: 400 });
    }
    const targetUser = await dbStore.getUser(target);
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim().slice(0, 64) : null;
    await dbStore.addContact(auth.user.username, target, nickname);
    const contacts = await dbStore.getContacts(auth.user.username);
    return NextResponse.json({ contacts }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to add contact' }, { status: 500 });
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
  await dbStore.removeContact(auth.user.username, target);
  return NextResponse.json({ success: true });
}
