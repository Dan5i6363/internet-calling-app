// In-memory sliding-window rate limiter (per-instance, zero external dependencies).
// Suitable for single-instance free-tier deployments; document distributed limits honestly.

const buckets = new Map();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets.entries()) {
    const active = entry.timestamps.filter((ts) => now - ts < entry.windowMs);
    if (active.length === 0) {
      buckets.delete(key);
    } else {
      entry.timestamps = active;
    }
  }
}, 60 * 1000);

if (cleanupTimer.unref) {
  cleanupTimer.unref();
}

function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry) {
    entry = { timestamps: [], windowMs };
    buckets.set(key, entry);
  } else {
    entry.windowMs = windowMs;
    entry.timestamps = entry.timestamps.filter((ts) => now - ts < windowMs);
  }

  if (entry.timestamps.length >= maxRequests) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((entry.timestamps[0] + windowMs - now) / 1000)
    );
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  entry.timestamps.push(now);
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - entry.timestamps.length),
  };
}

function getClientIp(req) {
  try {
    const forwarded =
      typeof req.headers?.get === 'function'
        ? req.headers.get('x-forwarded-for')
        : req.headers?.['x-forwarded-for'];
    if (forwarded && typeof forwarded === 'string') {
      const first = forwarded.split(',')[0].trim();
      if (first) return first.slice(0, 64);
    }
    const realIp =
      typeof req.headers?.get === 'function'
        ? req.headers.get('x-real-ip')
        : req.headers?.['x-real-ip'];
    if (realIp && typeof realIp === 'string') {
      return realIp.trim().slice(0, 64);
    }
    return req.socket?.remoteAddress || '127.0.0.1';
  } catch {
    return '127.0.0.1';
  }
}

function resetRateLimits() {
  buckets.clear();
}

module.exports = {
  checkRateLimit,
  getClientIp,
  resetRateLimits,
};
