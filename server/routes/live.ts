import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { AuthedRequest, optionalAuth, requireAuth } from '../middleware.js';
import { getIO } from '../realtime.js';

const router = Router();

router.get('/', optionalAuth, async (_req: AuthedRequest, res: Response) => {
  const streams = await prisma.liveStream.findMany({
    where: { isActive: true },
    include: {
      host: { include: { profile: true } },
      comments: {
        include: { author: { include: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: 25,
      },
    },
    orderBy: { startedAt: 'desc' },
  });
  res.json({ streams });
});

router.post('/', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { title, category = 'Creative' } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Stream title is required.' });
    return;
  }
  const stream = await prisma.liveStream.create({
    data: {
      hostId: req.user!.id,
      title: String(title).trim().slice(0, 120),
      category: String(category).slice(0, 40),
      isActive: true,
      viewerCount: 1,
    },
    include: { host: { include: { profile: true } }, comments: true },
  });
  getIO()?.emit('live:started', { stream });
  res.status(201).json({ stream });
});

router.post('/:streamId/comments', requireAuth, async (req: AuthedRequest, res: Response) => {
  const streamId = String(req.params.streamId);
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Comment cannot be empty.' });
    return;
  }
  const comment = await prisma.liveComment.create({
    data: { streamId, authorId: req.user!.id, content: content.slice(0, 300) },
    include: { author: { include: { profile: true } } },
  });
  getIO()?.to(`live:${streamId}`).emit('live:comment', { streamId, comment });
  res.status(201).json({ comment });
});

router.post('/:streamId/end', requireAuth, async (req: AuthedRequest, res: Response) => {
  const stream = await prisma.liveStream.findUnique({ where: { id: String(req.params.streamId) } });
  if (!stream || stream.hostId !== req.user!.id) {
    res.status(403).json({ error: 'Only the host can end this stream.' });
    return;
  }
  const updated = await prisma.liveStream.update({
    where: { id: stream.id },
    data: { isActive: false, endedAt: new Date() },
  });
  getIO()?.to(`live:${stream.id}`).emit('live:ended', { streamId: stream.id });
  res.json({ stream: updated });
});

export default router;
