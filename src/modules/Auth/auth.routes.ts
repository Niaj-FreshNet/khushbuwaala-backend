import { Router } from 'express';
import { AuthController } from './auth.controller';
import validateRequest from '../../middlewares/validateRequest';
import { authValidation } from './auth.validation';
import auth from '../../middlewares/auth';
import { limits } from '../../middlewares/rateLimit';
import { SocialAuthController } from './socialAuth.controller';

const router = Router();

// Public routes
router.post(
  '/register',
  limits.register,
  validateRequest(authValidation.UserRegisterValidationSchema),
  AuthController.register,
);

router.post('/verify-email', limits.tokenCheck, AuthController.verifyEmail);

router.post(
  '/login',
  limits.login,
  limits.loginPerEmail,
  validateRequest(authValidation.UserLoginValidationSchema),
  AuthController.login,
);

router.post('/forgot-password', limits.passwordEmail, AuthController.forgotPassword);
router.post('/reset-password/:token', limits.tokenCheck, AuthController.resetPassword);
// "Continue with Google / Facebook" (socialAuth.service.ts). The old /social-login route trusted an
// email sent by the browser and was removed (2026-12-05).
router.get('/oauth/providers', SocialAuthController.providers);
router.get('/oauth/:provider/start', SocialAuthController.start);
router.get('/oauth/:provider/callback', SocialAuthController.callback);
router.post('/oauth/exchange', limits.login, SocialAuthController.exchange);

// Protected routes
router.post('/change-password', auth('SUPER_ADMIN', 'ADMIN', 'SALESMAN', 'USER', 'INVESTOR'), AuthController.changePassword);
router.post('/refresh-token', AuthController.refreshToken);
router.post('/resend-verify-email-token', limits.passwordEmail, AuthController.resendVerifyEmail);

router.post('/make-admin', auth('SUPER_ADMIN'), AuthController.makeAdmin);
router.post('/make-salesman', auth('ADMIN', 'SUPER_ADMIN'), AuthController.makeSalesman);

router.patch(
  '/approve-role',
  auth('SUPER_ADMIN'),
  AuthController.approveOrUpdateUserRole
);

router.get('/get-me', auth('ADMIN', 'SUPER_ADMIN', 'SALESMAN', 'INVESTOR', 'USER'), AuthController.getMe);

// Logout route
router.post('/logout', AuthController.logout);

export const AuthRoutes = router;
