import type { NextFunction, Request, Response } from 'express';
import { User, toPublicUser } from '../models/User.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '../utils/jwt.js';

/**
 * Protects private API endpoints by verifying the httpOnly JWT cookie and active account state.
 */
export const requireAuth = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    let payload;
    try {
      payload = verifyAuthToken(token);
    } catch {
      throw new AppError(401, 'UNAUTHORIZED', 'Session is invalid or expired.');
    }

    const user = await User.findById(payload.sub);
    if (!user || user.status !== 'active') {
      throw new AppError(401, 'UNAUTHORIZED', 'Account is inactive or unavailable.');
    }

    req.user = toPublicUser(user);
    next();
  }
);
