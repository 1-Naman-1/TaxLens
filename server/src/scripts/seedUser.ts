import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { connectToDatabase, disconnectFromDatabase } from '../db/mongo.js';
import { User } from '../models/User.js';
import { log } from '../utils/logger.js';

const BCRYPT_COST_FACTOR = 12;

const seedEnvSchema = z.object({
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  SEED_USER_EMAIL: z.string().trim().email('SEED_USER_EMAIL must be a valid email').toLowerCase(),
  SEED_USER_PASSWORD: z
    .string()
    .min(10, 'SEED_USER_PASSWORD must be at least 10 characters long'),
});

async function seedSingleUser(): Promise<void> {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid seed configuration: ${details}`);
  }

  const { MONGODB_URI, SEED_USER_EMAIL, SEED_USER_PASSWORD } = parsed.data;

  await connectToDatabase(MONGODB_URI);

  try {
    const passwordHash = await bcrypt.hash(SEED_USER_PASSWORD, BCRYPT_COST_FACTOR);

    const existing = await User.findOne({ email: SEED_USER_EMAIL }).select('+passwordHash');
    if (existing) {
      existing.passwordHash = passwordHash;
      existing.status = 'active';
      await existing.save();
      log('info', 'seed_user_updated', { email: existing.email, status: existing.status });
    } else {
      const created = await User.create({
        email: SEED_USER_EMAIL,
        passwordHash,
        status: 'active',
        lastLoginAt: null,
      });
      log('info', 'seed_user_created', { email: created.email, status: created.status });
    }
  } finally {
    await disconnectFromDatabase();
  }
}

seedSingleUser().catch((err) => {
  log('error', 'seed_user_failed', {
    error: err instanceof Error ? err : new Error(String(err)),
  });
  process.exit(1);
});
