import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserRequest } from '../../../lib/auth';
import { dbStore } from '../../../lib/db';
const { validateAvatarUrl } = require('../../../../server/mediaValidation');

export async function GET(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { user } = auth;
  return NextResponse.json({
    profile: {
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

export async function PATCH(req: NextRequest) {
  const auth = await authenticateUserRequest(req, dbStore);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const updates: Record<string, any> = {};

    if (body.displayName !== undefined) {
      if (typeof body.displayName !== 'string' || !body.displayName.trim()) {
        return NextResponse.json({ error: 'Display name cannot be empty' }, { status: 400 });
      }
      updates.displayName = body.displayName.trim().slice(0, 64);
    }

    if (body.bio !== undefined) {
      if (typeof body.bio !== 'string') {
        return NextResponse.json({ error: 'Bio must be text' }, { status: 400 });
      }
      updates.bio = body.bio.trim().slice(0, 200);
    }

    if (body.avatarUrl !== undefined) {
      const checked = validateAvatarUrl(body.avatarUrl);
      if (!checked.valid) {
        return NextResponse.json({ error: checked.error }, { status: 400 });
      }
      updates.avatarUrl = checked.value;
    }

    const updated = await dbStore.updateUserProfile(auth.user.username, updates);
    return NextResponse.json({
      profile: {
        id: updated.id,
        username: updated.username,
        displayName: updated.displayName,
        avatarUrl: updated.avatarUrl || null,
        bio: updated.bio || '',
        lastSeenAt: updated.lastSeenAt || null,
        createdAt: updated.createdAt,
      },
    });
  } catch (err: any) {
    console.error('Profile update error:', err);
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }
}
