import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const category = req.query.category ? String(req.query.category) : null;
  const notifications = await prisma.notification.findMany({
    where: {
      recipientId: req.user!.id,
      ...(category && category !== 'ALL' ? { type: category } : {}),
    },
    include: {
      actor: { select: PUBLIC_USER_SELECT },
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  res.json({ notifications });
}));

router.post('/:id/read', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.notification.updateMany({
    where: { id: String(req.params.id), recipientId: req.user!.id },
    data: { isRead: true },
  });
  res.json({ ok: true });
}));

router.post('/read-all', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.notification.updateMany({
    where: { recipientId: req.user!.id, isRead: false },
    data: { isRead: true },
  });
  res.json({ ok: true });
}));

router.delete('/:id', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.notification.deleteMany({
    where: { id: String(req.params.id), recipientId: req.user!.id },
  });
  res.json({ ok: true });
}));

export default router;
