import type { PublicUserDTO } from '../models/User.js';

declare global {
  namespace Express {
    interface Request {
      user?: PublicUserDTO;
    }
  }
}

export {};
