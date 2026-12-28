import { NextRequest, NextResponse } from 'next/server';
import { dbStore } from '../../../../lib/db';
import { verifyPassword, createToken } from '../../../../lib/auth';
const { checkRateLimit, getClientIp } = require('../../../../../server/rateLimit');

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limit = checkRateLimit(`auth_login:${ip}`, 15, 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many login attempts. Try again in ${limit.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { username, password } = body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }

    if (password.length > 128) {
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    const cleanUsername = username.trim().toLowerCase();
    const userLimit = checkRateLimit(`auth_login_user:${cleanUsername}`, 10, 60 * 1000);
    if (!userLimit.allowed) {
      return NextResponse.json(
        { error: `Too many attempts for this account. Try again in ${userLimit.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    const user = await dbStore.getUser(cleanUsername);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    const token = createToken({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      tv: user.tokenVersion || 1,
    });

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
      token,
    });
  } catch (err: any) {
    console.error('Login error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
