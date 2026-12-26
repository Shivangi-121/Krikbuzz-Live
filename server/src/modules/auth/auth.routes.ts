import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { AuthService } from './auth.service';

const signupSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  // POST /api/auth/signup
  router.post('/signup', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join('; ');
        throw new AppError(`Invalid signup input: ${msg}`, 400);
      }
      const result = await authService.signup(parsed.data);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  // POST /api/auth/login
  router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join('; ');
        throw new AppError(`Invalid login input: ${msg}`, 400);
      }
      const result = await authService.login(parsed.data);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
