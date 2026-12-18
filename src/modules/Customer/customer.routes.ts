// /api/customers — one record per person (plan: KHUSHBUWAALA_CUSTOMER_JOURNEY_PLAN.md, Phase 1)
import { Router } from 'express';
import auth from '../../middlewares/auth';
import { CustomerController as C } from './customer.controller';

const router = Router();
const staff = auth('ADMIN', 'SUPER_ADMIN');

router.get('/', staff, C.list);
router.get('/follow-ups', staff, C.followUps);
router.patch('/follow-ups/:followUpId', staff, C.updateFollowUp);
router.delete('/notes/:noteId', staff, C.deleteNote);
// the sale form (showroom staff too)
router.get('/lookup/:phone', auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'), C.lookup);
router.get('/:id', staff, C.getOne);
router.patch('/:id', staff, C.update);
router.post('/:id/notes', staff, C.addNote);
router.post('/:id/follow-ups', staff, C.addFollowUp);
router.put('/:id/offers', staff, C.setOffers);
router.post('/:id/merge', auth('SUPER_ADMIN'), C.merge);

export const CustomerRoutes = router;
