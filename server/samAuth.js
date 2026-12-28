const { extractBearerToken, hashToken, authenticateUserRequest } = require('./auth');
const { getClientIp } = require('./rateLimit');

const ALL_SAM_SCOPES = [
  'status:read',
  'contacts:read',
  'messages:read',
  'messages:request',
  'messages:send_approved',
  'calls:request',
  'calls:initiate_approved',
  'events:read',
  'audit:read',
];

const DEFAULT_SAM_SCOPES = [
  'status:read',
  'contacts:read',
  'messages:read',
  'messages:request',
  'messages:send_approved',
  'calls:request',
  'calls:initiate_approved',
  'events:read',
  'audit:read',
];

function sanitizeScopes(requestedScopes) {
  if (!Array.isArray(requestedScopes) || requestedScopes.length === 0) {
    return [...DEFAULT_SAM_SCOPES];
  }
  const allowed = new Set(ALL_SAM_SCOPES);
  const filtered = [...new Set(requestedScopes.filter((s) => typeof s === 'string' && allowed.has(s)))];
  return filtered;
}

/**
 * Authenticates a SAM API request using a scoped `vsam_` token (SHA-256 matched)
 * OR optionally an owner user JWT when `allowUserJwt: true`.
 * Never grants a SAM token user-only privileges (token management or self-approval).
 */
async function authenticateSamRequest(req, dbStore, { requiredScope = null, allowUserJwt = false } = {}) {
  const bearer = extractBearerToken(req);
  if (!bearer) return { ok: false, status: 401, error: 'Missing Authorization bearer token' };

  if (bearer.startsWith('vsam_')) {
    const tokenHash = hashToken(bearer);
    const tokenRecord = await dbStore.findSamTokenByHash(tokenHash);
    if (!tokenRecord || tokenRecord.revokedAt) {
      return { ok: false, status: 401, error: 'Invalid or revoked SAM token' };
    }
    if (requiredScope && !tokenRecord.scopes.includes(requiredScope)) {
      return {
        ok: false,
        status: 403,
        error: `SAM token missing required scope: ${requiredScope}`,
        tokenRecord,
      };
    }
    try {
      const touchRes = dbStore.touchSamToken(tokenRecord.id);
      if (touchRes && typeof touchRes.catch === 'function') touchRes.catch(() => {});
    } catch {
      // Non-fatal
    }
    return {
      ok: true,
      mode: 'sam_token',
      ownerUsername: tokenRecord.ownerUsername,
      tokenRecord,
      ip: getClientIp(req),
    };
  }

  if (allowUserJwt) {
    const userAuth = await authenticateUserRequest(req, dbStore);
    if (userAuth) {
      return {
        ok: true,
        mode: 'user_jwt',
        ownerUsername: userAuth.user.username,
        user: userAuth.user,
        tokenRecord: null,
        ip: getClientIp(req),
      };
    }
  }

  return { ok: false, status: 401, error: 'Unauthorized' };
}

async function logSamAudit(dbStore, authCtx, action, target, status, detail = null) {
  try {
    await dbStore.addSamAuditLog({
      ownerUsername: authCtx.ownerUsername,
      tokenId: authCtx.tokenRecord?.id || null,
      action,
      target: target || null,
      status,
      detail,
      ip: authCtx.ip || null,
    });
  } catch (err) {
    console.error('[SAM Audit] Failed to write audit log:', err.message);
  }
}

module.exports = {
  ALL_SAM_SCOPES,
  DEFAULT_SAM_SCOPES,
  sanitizeScopes,
  authenticateSamRequest,
  logSamAudit,
};
