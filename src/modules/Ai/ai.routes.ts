import { Router } from 'express';
import auth from '../../middlewares/auth';
import aiKeyAuth from './ai.auth';
import { AiController } from './ai.controller';

const router = Router();

// The AI worker (x-ai-key): read the day's figures, send its briefing, read it back at night.
// It has no other access, and it cannot publish.
router.get('/worker/daily-inputs', aiKeyAuth, AiController.dailyInputs);
router.post('/worker/briefings', aiKeyAuth, AiController.pushBriefing);
router.get('/worker/briefings/:day', aiKeyAuth, AiController.workerBriefing);

// The admin panel's "AI Daily Briefing" tab.
router.get('/briefings', auth('ADMIN', 'SUPER_ADMIN'), AiController.listBriefings);
router.get('/briefings/:day', auth('ADMIN', 'SUPER_ADMIN'), AiController.getBriefing);
router.patch('/tasks/:id', auth('ADMIN', 'SUPER_ADMIN'), AiController.updateTask);

// Anything that reaches the public Page is the Super Admin's decision.
router.patch('/briefings/:id/page-post', auth('SUPER_ADMIN'), AiController.editPost);
router.post('/briefings/:id/page-post/skip', auth('SUPER_ADMIN'), AiController.skipPost);
router.post('/briefings/:id/page-post/publish', auth('SUPER_ADMIN'), AiController.publishPost);

export const AiRoutes = router;
