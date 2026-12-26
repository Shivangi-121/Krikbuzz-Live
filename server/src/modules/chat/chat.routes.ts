import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { ChatService } from './chat.service';

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text cannot be empty')
    .max(400, 'Message text cannot exceed 400 characters'),
});

export function createChatRouter(
  chatService: ChatService,
  requireAuth: (req: Request, res: Response, next: NextFunction) => void,
  onApprovedMessage?: (msg: {
    matchId: string;
    id: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  }) => void
): Router {
  const router = Router({ mergeParams: true });

  // GET /api/matches/:id/chat
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id ?? '').trim();
      const messages = await chatService.listMessages(matchId);
      res.status(200).json({ messages });
    } catch (error) {
      next(error);
    }
  });

  // POST /api/matches/:id/chat
  router.post('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id ?? '').trim();
      if (!matchId) throw new AppError('Match ID is required', 400);

      const parsed = chatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join('; ');
        throw new AppError(`Invalid chat message: ${msg}`, 400);
      }

      const message = await chatService.postMessage({
        matchId,
        userId: req.user!.sub,
        userName: req.user!.name,
        text: parsed.data.text,
      });

      onApprovedMessage?.(message);
      res.status(201).json({ message });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
