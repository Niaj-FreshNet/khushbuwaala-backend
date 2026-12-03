import AppError from '../../errors/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { AuthServices } from './auth.service';
import { authValidation } from './auth.validation';
import { requireUser } from '../../utils/requestUser';

const register = catchAsync(async (req, res) => {
  const result = await AuthServices.register(req.body);
  const isok = result ? true : false;
  sendResponse(res, {
    statusCode: isok ? 201 : 400,
    success: isok,
    message: isok
      ? 'Registration Successfull please verify your email!'
      : 'Registration Failed',
    data: isok ? result : [],
  });
});

const verifyEmail = catchAsync(async (req, res) => {
  const { token, email } = req.body;

  const result = await AuthServices.verifyEmail(email, token);

  const isok = result ? true : false;

  sendResponse(res, {
    statusCode: isok ? 200 : 400,
    success: isok,
    message: isok
      ? 'Email Verification Successfull'
      : 'Email Verification Failed',
    data: isok ? result : [],
  });
});

const login = catchAsync(async (req, res) => {
  const { email, password } = req.body;
  const result = await AuthServices.login({ email, password });

  if (!result) {
    return sendResponse(res, {
      statusCode: 400,
      success: false,
      message: 'Login Failed',
      data: [],
    });
  }

  // set refresh token in httpOnly cookie
  res.cookie('refreshToken', result.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Login Successful',
    data: {
      user: result.user,
      accessToken: result.accessToken,
    },
  });
});

const forgotPassword = catchAsync(async (req, res) => {
  const { email } = req.body;
  const result = await AuthServices.forgotPassword(email);
  const isok = result ? true : false;

  sendResponse(res, {
    statusCode: isok ? 200 : 400,
    success: isok,
    message: isok
      ? 'If an account exists for this email, a password reset link has been sent.'
      : 'Password Reset Link Sent To Your Email Failed',
  });
});

const resetPassword = catchAsync(async (req, res) => {
  const token = req.params.token;
  // Match whatever key your form/schema sends ('password' or 'newPassword')
  const { password, newPassword } = req.body;
  const passwordToUse = password || newPassword;

  // Call the service using only token and password (no email needed)
  const result = await AuthServices.resetPassword(token, passwordToUse);
  const isok = result ? true : false;

  sendResponse(res, {
    statusCode: isok ? 200 : 400,
    success: isok,
    message: isok ? 'Password Reset Successful' : 'Password Reset Failed',
  });
});

const changePassword = catchAsync(async (req, res) => {
  const { email } = requireUser(req);

  const { oldPassword, newPassword } =
    authValidation.changePasswordValidationSchema.parse(req.body);


  const result = await AuthServices.changePassword(
    email,
    oldPassword,
    newPassword,
  );
  const isok = result ? true : false;
  sendResponse(res, {
    statusCode: isok ? 200 : 400,
    success: isok,
    message: isok ? 'Password Changed Successfull' : 'Password Change Failed',
  });
});

const refreshToken = catchAsync(async (req, res) => {
  const token = req.cookies['refreshToken'];

  if (!token) {
    throw new AppError(401, 'Refresh token missing');
  }

  const result = await AuthServices.refreshToken(token);

  // Renew the long-lived cookie too, so someone who uses the admin at least once a week is never
  // asked to sign in again (it used to run out 7 days after signing in, however often it was used).
  if (result?.refreshToken) {
    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });
  }

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result
      ? 'Access Token Generated Successfully'
      : 'Access Token Generation Failed',
    data: result ? { accessToken: result.accessToken } : [],
  });
});

const resendVerifyEmail = catchAsync(async (req, res) => {
  const { email } = req.body;
  if (!email) {
    throw new AppError(400, 'Email is required');
  }
  const result = await AuthServices.resendVerifyEmail(email);
  const isok = result ? true : false;
  sendResponse(res, {
    statusCode: isok ? 200 : 400,
    success: isok,
    message: isok
      ? 'Verification Email Sent Successfully!'
      : 'Verification Email Sending Failed',
  });
});

const makeAdmin = catchAsync(async (req, res) => {
  const result = await AuthServices.makeAdmin(req.body);

  // set refresh token in httpOnly cookie
  res.cookie('refreshToken', result.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Admin created/updated successfully!',
    data: {
      user: result.result,
      accessToken: result.accessToken,
    },
  });
});

const makeSalesman = catchAsync(async (req, res) => {
  const result = await AuthServices.makeSalesman(req.body);

  // set refresh token in httpOnly cookie
  res.cookie('refreshToken', result.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Salesman created/updated successfully!',
    data: {
      user: result.result,
      accessToken: result.accessToken,
    },
  });
});

const approveOrUpdateUserRole = catchAsync(async (req, res) => {
  const adminId = requireUser(req).id;
  const result = await AuthServices.approveOrUpdateUserRole(adminId, req.body);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "User role and approval updated successfully",
    data: result,
  });
});

const socialLogin = catchAsync(async (req, res) => {
  const result = await AuthServices.socialLogin(req.body);

  // set refresh token in httpOnly cookie
  res.cookie('refreshToken', result.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Login Successful',
    data: {
      user: result.user,
      accessToken: result.accessToken,
    },
  });
});

const getMe = catchAsync(async (req, res) => {

  const user = await AuthServices.getMe(req.user?.id);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'User retrieved successfully',
    data: user,
  });
});

const logout = catchAsync(async (req, res) => {
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const, // 👈 Add "as const" here
  };

  // 1. Clear the refresh token
  res.clearCookie('refreshToken', cookieOptions);

  // 2. Also clear the access token if your backend sets it as a cookie!
  res.clearCookie('accessToken', cookieOptions);
  res.clearCookie('access_token', cookieOptions);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Logged out successfully',
  });
});

export const AuthController = {
  register,
  verifyEmail,
  login,
  forgotPassword,
  resetPassword,
  changePassword,
  refreshToken,
  resendVerifyEmail,
  makeAdmin,
  makeSalesman,
  approveOrUpdateUserRole,
  socialLogin,
  getMe,
  logout
};
