const {
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  hashToken,
  generateApiToken,
  extractBearerToken,
  authenticateUserRequest,
  isUsernameValid,
} = require('../../server/auth.js');

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  bio?: string;
  lastSeenAt?: string | null;
  createdAt?: string;
}

export {
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  hashToken,
  generateApiToken,
  extractBearerToken,
  authenticateUserRequest,
  isUsernameValid,
};
