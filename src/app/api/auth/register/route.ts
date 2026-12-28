import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
import { hashPassword, createToken, isUsernameValid } from '../../../../lib/auth';
const { checkRateLimit, getClientIp } = require('../../../../../server/rateLimit');

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`auth_register:${ip}`, 10, 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many registration attempts. Try again in ${limit.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { username, password, displayName } = body || {};

    if (!username || typeof username !== 'string') {
      return NextResponse.json({ error: 'Username is required' }, { status: 400 });
    }

    const cleanUsername = username.trim().toLowerCase();
    if (!isUsernameValid(cleanUsername)) {
      return NextResponse.json(
        { error: 'Username must be 3-20 characters using lowercase letters, numbers, and underscores' },
        { status: 400 }
      );
    }

    if (!password || typeof password !== 'string' || password.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters' },
        { status: 400 }
      );
    }

    if (password.length > 128) {
      return NextResponse.json(
        { error: 'Password must be at most 128 characters' },
        { status: 400 }
      );
    }

    const existing = await dbStore.getUser(cleanUsername);
    if (existing) {
      return NextResponse.json({ error: 'Username is already taken' }, { status: 409 });
    }

    const safeDisplayName =
      displayName && typeof displayName === 'string' && displayName.trim()
        ? displayName.trim().slice(0, 64)
        : cleanUsername;

    const passwordHash = hashPassword(password);
    const newUser = await dbStore.createUser({
      username: cleanUsername,
      displayName: safeDisplayName,
      passwordHash,
    });

    const token = createToken({
      id: newUser.id,
      username: newUser.username,
      displayName: newUser.displayName,
      tv: newUser.tokenVersion || 1,
    });

    return NextResponse.json(
      {
        user: {
          id: newUser.id,
          username: newUser.username,
          displayName: newUser.displayName,
          avatarUrl: newUser.avatarUrl || null,
          bio: newUser.bio || '',
          createdAt: newUser.createdAt,
        },
        token,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err.message === 'Username already exists') {
      return NextResponse.json({ error: 'Username is already taken' }, { status: 409 });
    }
    console.error('Registration error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
