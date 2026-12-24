import type { CookieOptions } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { getEnv, parseDurationToMs } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'taxlens_session';

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

/**
 * Signs a compact JWT containing only user ID and email (no sensitive claims).
 */
export function signAuthToken(payload: AuthTokenPayload): string {
  const env = getEnv();
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, env.JWT_SECRET, options);
}

/**
 * Verifies a JWT signature and expiry, returning typed claims or throwing.
 */
export function verifyAuthToken(token: string): AuthTokenPayload {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET);

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.email !== 'string'
  ) {
    throw new Error('Malformed JWT payload');
  }

  return {
    sub: decoded.sub,
    email: decoded.email,
  };
}

/**
 * Builds consistent httpOnly cookie options for both login and logout clearing.
 */
export function getAuthCookieOptions(forClearing = false): CookieOptions {
  const env = getEnv();
  const base: CookieOptions = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
  };

  if (!forClearing) {
    base.maxAge = parseDurationToMs(env.JWT_EXPIRES_IN);
  }

  return base;
}
