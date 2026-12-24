import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { User, toPublicUser } from '../models/User.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions, signAuthToken } from '../utils/jwt.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').toLowerCase(),
  password: z.string().min(1, 'Password is required.').max(256, 'Password is too long.'),
});

const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(
      new AppError(
        429,
        'RATE_LIMITED',
        'Too many sign-in attempts. Please wait 15 minutes before trying again.'
      )
    );
  },
});

/**
 * POST /api/auth/login
 * Authenticates the single authorised user and issues an httpOnly JWT cookie.
 */
authRouter.post(
  '/login',
  loginRateLimiter,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;

    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    if (user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled.');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const token = signAuthToken({
      sub: user.id ?? String(user._id),
      email: user.email,
    });

    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions(false));
    res.status(200).json({
      user: toPublicUser(user),
    });
  })
);

/**
 * POST /api/auth/logout
 * Clears the authentication cookie cleanly.
 */
authRouter.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions(true));
  res.status(200).json({
    message: 'Signed out successfully.',
  });
});

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's safe metadata.
 */
authRouter.get('/me', requireAuth, (req, res) => {
  res.status(200).json({
    user: req.user,
  });
});

authRouter.use((req, _res, next) => {
  next(
    new AppError(
      404,
      'NOT_FOUND',
      `Route not found: ${req.method} ${req.originalUrl.split('?')[0]}`
    )
  );
});
