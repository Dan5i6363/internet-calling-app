// Strict server-side validation for small inline image attachments & avatars.
// SVG/HTML/JS are intentionally forbidden to prevent stored XSS.

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_ATTACHMENT_BYTES = 256 * 1024; // 256 KB decoded
const MAX_AVATAR_BYTES = 128 * 1024; // 128 KB decoded

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a or GIF89a
  const header6 = buffer.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return 'image/gif';
  }

  // WEBP: RIFF....WEBP
  const riff = buffer.subarray(0, 4).toString('ascii');
  const webp = buffer.subarray(8, 12).toString('ascii');
  if (riff === 'RIFF' && webp === 'WEBP') {
    return 'image/webp';
  }

  return null;
}

function sanitizeFileName(name) {
  if (!name || typeof name !== 'string') return 'image';
  const cleaned = name
    .replace(/[\r\n\t\0\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 80);
  return cleaned || 'image';
}

function validateImageDataUrl(dataUrl, maxBytes = MAX_ATTACHMENT_BYTES) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return { valid: false, error: 'Image must be a valid base64 data URL' };
  }

  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) {
    return { valid: false, error: 'Unsupported or malformed image data URL' };
  }

  const declaredMime = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(declaredMime)) {
    return { valid: false, error: 'Only PNG, JPEG, WebP, and GIF images are allowed' };
  }

  const base64Clean = match[2].replace(/\s+/g, '');
  let buffer;
  try {
    buffer = Buffer.from(base64Clean, 'base64');
  } catch {
    return { valid: false, error: 'Invalid base64 image payload' };
  }

  if (buffer.length === 0) {
    return { valid: false, error: 'Image payload is empty' };
  }

  if (buffer.length > maxBytes) {
    return {
      valid: false,
      error: `Image exceeds maximum size of ${Math.round(maxBytes / 1024)} KB`,
    };
  }

  const detectedMime = detectImageMime(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    return { valid: false, error: 'Image file signature does not match an allowed format' };
  }

  return {
    valid: true,
    mime: detectedMime,
    size: buffer.length,
    dataUrl: `data:${detectedMime};base64,${buffer.toString('base64')}`,
  };
}

function validateAvatarUrl(value) {
  if (value === null || value === undefined || value === '') {
    return { valid: true, value: null };
  }
  const checked = validateImageDataUrl(value, MAX_AVATAR_BYTES);
  if (!checked.valid) return checked;
  return { valid: true, value: checked.dataUrl };
}

module.exports = {
  ALLOWED_IMAGE_MIMES,
  MAX_ATTACHMENT_BYTES,
  MAX_AVATAR_BYTES,
  detectImageMime,
  sanitizeFileName,
  validateImageDataUrl,
  validateAvatarUrl,
};
