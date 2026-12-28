const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters.');
  }
  return secret;
}

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function verifyPassword(password, hash) {
  if (typeof password !== 'string' || typeof hash !== 'string') return false;
  return bcrypt.compareSync(password, hash);
}

function createToken(payload, expiresIn = '7d') {
  return jwt.sign(payload, getJwtSecret(), { expiresIn, algorithm: 'HS256' });
}

function verifyToken(token) {
  const secret = getJwtSecret();
  if (!token || typeof token !== 'string') return null;
  try {
    return jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch (err) {
    return null;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function generateApiToken(prefix = 'vsam_') {
  return prefix + crypto.randomBytes(32).toString('base64url');
}

function extractBearerToken(req) {
  const header =
    typeof req.headers?.get === 'function'
      ? req.headers.get('authorization')
      : req.headers?.authorization;
  if (!header || typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

async function authenticateUserRequest(req, dbStore) {
  const token = extractBearerToken(req);
  if (!token || token.startsWith('vsam_')) return null;

  const decoded = verifyToken(token);
  if (!decoded || !decoded.username) return null;

  const user = await dbStore.getUser(decoded.username);
  if (!user) return null;

  const currentVersion = user.tokenVersion || 1;
  if (decoded.tv !== undefined && decoded.tv !== currentVersion) {
    return null;
  }

  return { user, decoded, token };
}

function isUsernameValid(username) {
  return typeof username === 'string' && /^[a-z0-9_]{3,20}$/.test(username.trim().toLowerCase());
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  hashToken,
  generateApiToken,
  extractBearerToken,
  authenticateUserRequest,
  isUsernameValid,
  timingSafeEquals,
};
