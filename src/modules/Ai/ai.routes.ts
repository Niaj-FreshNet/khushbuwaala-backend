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
// The worker may propose actions and read what became of them. It can never approve or execute one.
router.post('/worker/actions', aiKeyAuth, AiController.stageActions);
router.get('/worker/actions', aiKeyAuth, AiController.workerActions);
// The watchdog (every 2 hours): read today so far, send the alerts it found. Alerts are information only.
router.get('/worker/pulse-inputs', aiKeyAuth, AiController.pulseInputs);
router.post('/worker/pulse', aiKeyAuth, AiController.receivePulse);

// The admin panel's "AI Daily Briefing" tab.
router.get('/briefings', auth('ADMIN', 'SUPER_ADMIN'), AiController.listBriefings);
router.get('/briefings/:day', auth('ADMIN', 'SUPER_ADMIN'), AiController.getBriefing);
router.patch('/tasks/:id', auth('ADMIN', 'SUPER_ADMIN'), AiController.updateTask);

// Anything that reaches the public Page is the Super Admin's decision.
router.patch('/briefings/:id/page-post', auth('SUPER_ADMIN'), AiController.editPost);
router.post('/briefings/:id/page-post/skip', auth('SUPER_ADMIN'), AiController.skipPost);
router.post('/briefings/:id/page-post/publish', auth('SUPER_ADMIN'), AiController.publishPost);

// The watchdog's latest check and its alerts. Any admin may mark an alert as seen.
router.get('/pulse', auth('ADMIN', 'SUPER_ADMIN'), AiController.pulseView);
router.post('/alerts/:id/ack', auth('ADMIN', 'SUPER_ADMIN'), AiController.ackAlert);

// AI actions. Reading: admins. Approving, rejecting, undoing and settings: the Super Admin only.
router.get('/actions', auth('ADMIN', 'SUPER_ADMIN'), AiController.listActions);
router.get('/actions/log', auth('ADMIN', 'SUPER_ADMIN'), AiController.actionLog);
router.get('/actions/settings', auth('ADMIN', 'SUPER_ADMIN'), AiController.actionSettings);
router.patch('/actions/settings', auth('SUPER_ADMIN'), AiController.saveActionSettings);
router.get('/actions/:id', auth('ADMIN', 'SUPER_ADMIN'), AiController.getAction);
router.post('/actions/:id/refresh', auth('ADMIN', 'SUPER_ADMIN'), AiController.refreshAction);
router.post('/actions/:id/execute', auth('SUPER_ADMIN'), AiController.executeAction);
router.post('/actions/:id/reject', auth('SUPER_ADMIN'), AiController.rejectAction);
router.post('/actions/:id/revert', auth('SUPER_ADMIN'), AiController.revertAction);

// Growth lists (calls, refills, restock, bundles). Customer details: admins only, never the worker.
// Noting an outcome changes nothing in the shop; the settings (messages, days, bundle percent) are the Super Admin's.
router.get('/growth', auth('ADMIN', 'SUPER_ADMIN'), AiController.growthView);
router.post('/growth/follow-ups', auth('ADMIN', 'SUPER_ADMIN'), AiController.growthFollowUp);
router.patch('/growth/settings', auth('SUPER_ADMIN'), AiController.growthSettings);

// AI chat (stage 4): the Super Admin only, and only their own chats. Answers can propose action cards, never execute.
router.get('/chats', auth('SUPER_ADMIN'), AiController.chatList);
router.post('/chats/messages', auth('SUPER_ADMIN'), AiController.chatSend);
router.get('/chats/:id', auth('SUPER_ADMIN'), AiController.chatGet);

// AI inbox (stage 5): Messenger and Instagram chats. Reading and AI drafts: admins (drafts have a daily cap).
// Sending a reply: the Super Admin only, and only after the Super Admin has switched sending on.
router.get('/inbox', auth('ADMIN', 'SUPER_ADMIN'), AiController.inboxView);
router.patch('/inbox/settings', auth('SUPER_ADMIN'), AiController.inboxSettings);
router.get('/inbox/:id', auth('ADMIN', 'SUPER_ADMIN'), AiController.inboxThread);
router.post('/inbox/:id/draft', auth('ADMIN', 'SUPER_ADMIN'), AiController.inboxDraft);
router.post('/inbox/:id/reply', auth('SUPER_ADMIN'), AiController.inboxReply);

// Weekly boardroom (stage 6). The worker reads the week's figures and sends its review (x-ai-key). Reading the review
// and ticking off its moves: the Super Admin only (it shows product margins, which come from cost prices).
router.get('/worker/weekly-inputs', aiKeyAuth, AiController.weeklyInputs);
router.post('/worker/weekly', aiKeyAuth, AiController.pushWeekly);
router.get('/weekly', auth('SUPER_ADMIN'), AiController.weeklyList);
router.get('/weekly/:weekEnd', auth('SUPER_ADMIN'), AiController.weeklyGet);
router.patch('/weekly/:id/moves/:index', auth('SUPER_ADMIN'), AiController.weeklyMove);

// Competitor radar (stage 7). The worker reads the list of shops and sends its nightly report (x-ai-key); it reads only
// public websites and public Instagram business profiles. Reading: admins. The list and the moves: the Super Admin.
router.get('/worker/competitors', aiKeyAuth, AiController.workerCompetitors);
router.post('/worker/radar', aiKeyAuth, AiController.pushRadar);
router.get('/competitors', auth('ADMIN', 'SUPER_ADMIN'), AiController.competitorList);
router.post('/competitors', auth('SUPER_ADMIN'), AiController.competitorCreate);
router.patch('/competitors/:id', auth('SUPER_ADMIN'), AiController.competitorUpdate);
router.delete('/competitors/:id', auth('SUPER_ADMIN'), AiController.competitorDelete);
router.get('/radar', auth('ADMIN', 'SUPER_ADMIN'), AiController.radarList);
router.get('/radar/:day', auth('ADMIN', 'SUPER_ADMIN'), AiController.radarGet);
router.patch('/radar/:id/moves/:index', auth('SUPER_ADMIN'), AiController.radarMove);

export const AiRoutes = router;
