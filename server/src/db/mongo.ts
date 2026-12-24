import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { log } from '../utils/logger.js';

const READY_STATE_LABELS: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

export interface DatabaseStatus {
  state: string;
  connected: boolean;
}

/**
 * Connects Mongoose to MongoDB Atlas using validated runtime config.
 */
export async function connectToDatabase(mongoUri?: string): Promise<void> {
  const uri = mongoUri ?? getEnv().MONGODB_URI;
  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
  });

  log('info', 'Connected to MongoDB');
}

/**
 * Gracefully closes the active MongoDB connection.
 */
export async function disconnectFromDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    log('info', 'Disconnected from MongoDB');
  }
}

/**
 * Reports non-sensitive connection state for /api/health.
 */
export function getDatabaseStatus(): DatabaseStatus {
  const readyState = mongoose.connection.readyState;
  return {
    state: READY_STATE_LABELS[readyState] ?? 'unknown',
    connected: readyState === 1,
  };
}
