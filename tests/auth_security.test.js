const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createToken, verifyToken } = require('../server/auth');

function withJwtSecret(secret, callback) {
  const previous = process.env.JWT_SECRET;
  if (secret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = secret;
  try {
    callback();
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
}

test('token creation fails closed when JWT_SECRET is missing', () => {
  withJwtSecret(undefined, () => {
    assert.throws(() => createToken({ sub: 'test-user' }), /JWT_SECRET must be configured/);
  });
});

test('token verification fails closed when JWT_SECRET is missing', () => {
  withJwtSecret(undefined, () => {
    assert.throws(() => verifyToken('token'), /JWT_SECRET must be configured/);
  });
});

test('short JWT secrets are rejected', () => {
  withJwtSecret('too-short', () => {
    assert.throws(() => createToken({ sub: 'test-user' }), /at least 32 characters/);
  });
});

test('tokens verify only with the configured secret', () => {
  const secret = crypto.randomBytes(32).toString('hex');
  withJwtSecret(secret, () => {
    const token = createToken({ sub: 'test-user' });
    assert.equal(verifyToken(token).sub, 'test-user');
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
    assert.equal(verifyToken(token), null);
  });
});
