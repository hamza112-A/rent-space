const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const config = require('../config/env');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const prisma = require('../config/prisma');
const userService = require('../services/userService');
const { sendEmail } = require('../services/emailService');
const { sendSMS } = require('../services/smsService');
const { generateOTP } = require('../utils/otpGenerator');
const { validateInput } = require('../utils/validation');
const asyncHandler = require('../middleware/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const {
  cookieOptions,
  ACCESS_TOKEN_MAX_AGE_MS,
  REFRESH_TOKEN_MAX_AGE_MS,
  CLEAR_COOKIE_MAX_AGE_MS
} = require('../utils/cookieOptions');

// type -> the flattened column names each OTP flow touches.
const VERIFICATION_FIELDS = {
  email: {
    verified: 'emailVerified',
    verifiedAt: 'emailVerifiedAt',
    code: 'emailVerificationToken',
    expires: 'emailVerificationExpires',
    attempts: 'emailVerificationAttempts',
    lastSentAt: 'emailVerificationLastSent'
  },
  phone: {
    verified: 'phoneVerified',
    verifiedAt: 'phoneVerifiedAt',
    code: 'phoneOtp',
    expires: 'phoneOtpExpires',
    attempts: 'phoneVerificationAttempts',
    lastSentAt: 'phoneVerificationLastSent'
  }
};

// @desc    Register user
// @route   POST /api/v1/auth/register
// @access  Public
const register = asyncHandler(async (req, res, next) => {
  const { fullName, email, phone, password, role } = req.body;

  const validation = validateInput({
    fullName: { value: fullName, rules: ['required', 'string', 'max:100'] },
    email: { value: email, rules: ['required', 'email'] },
    phone: { value: phone, rules: ['required', 'phone'] },
    password: { value: password, rules: ['required', 'string', 'min:8'] },
    role: { value: role, rules: ['required', 'in:owner,borrower,both'] }
  });

  if (!validation.isValid) {
    return next(new ErrorResponse('Validation failed', 400, validation.errors));
  }

  const existingUser = await prisma.user.findFirst({ where: { OR: [{ email }, { phone }] } });

  // An existing row that never got its email verified is a stranded signup
  // attempt (e.g. the verification email failed to send/arrive) — let it be
  // retried instead of permanently blocking that email/phone.
  if (existingUser && existingUser.emailVerified) {
    return next(new ErrorResponse('User already exists with this email or phone', 400));
  }

  const emailOTP = generateOTP();
  const phoneOTP = generateOTP();
  const otpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  const data = {
    fullName,
    email,
    phone,
    password: await userService.hashPassword(password),
    role,
    emailVerificationToken: emailOTP,
    emailVerificationExpires: otpExpires,
    emailVerificationLastSent: new Date(),
    phoneOtp: phoneOTP,
    phoneOtpExpires: otpExpires,
    phoneVerificationLastSent: new Date()
  };

  const user = existingUser
    ? await prisma.user.update({ where: { id: existingUser.id }, data })
    : await prisma.user.create({ data });

  try {
    await Promise.all([
      sendEmail({
        to: email,
        subject: 'Verify Your Email - Urdu Rent Space',
        template: 'emailVerification',
        data: { fullName, otp: emailOTP, expiresIn: '10 minutes' }
      }),
      sendSMS({
        to: phone,
        message: `Your Urdu Rent Space verification code is: ${phoneOTP}. Valid for 10 minutes.`
      })
    ]);
  } catch (error) {
    console.error('Failed to send verification messages:', error);
    // Don't fail registration if email/SMS fails
  }

  res.status(201).json({
    success: true,
    data: {
      userId: user.id,
      email: user.email,
      message: 'Registration successful. Please verify your email and phone number.',
      verificationRequired: { email: true, phone: true }
    }
  });
});

// @desc    Login user
// @route   POST /api/v1/auth/login
// @access  Public
const login = asyncHandler(async (req, res, next) => {
  const { email, phone, password } = req.body;

  if (!password) {
    return next(new ErrorResponse('Password is required', 400));
  }

  if (!email && !phone) {
    return next(new ErrorResponse('Email or phone is required', 400));
  }

  const user = await prisma.user.findUnique({ where: email ? { email } : { phone } });

  if (!user) {
    return next(new ErrorResponse('Invalid credentials', 401));
  }

  if (userService.isLocked(user)) {
    return next(new ErrorResponse('Account is temporarily locked due to too many failed login attempts', 423));
  }

  if (user.status === 'suspended') {
    return next(new ErrorResponse('Account is suspended', 403));
  }

  if (user.status === 'banned') {
    return next(new ErrorResponse('Account is banned', 403));
  }

  // Deleted is a soft-delete tombstone (see deleteAccount) — unlike
  // 'deactivated', logging back in must not revive it.
  if (user.status === 'deleted') {
    return next(new ErrorResponse('Invalid credentials', 401));
  }

  const isMatch = await userService.matchPassword(password, user.password);

  if (!isMatch) {
    await userService.incLoginAttempts(user);
    return next(new ErrorResponse('Invalid credentials', 401));
  }

  // A correct-password login on a self-deactivated account reactivates it —
  // see deactivateAccount() and docs/redesign/10-settings.md.
  const update = { lastLogin: new Date() };
  const reactivated = user.status === 'deactivated';
  if (reactivated) update.status = 'active';
  if (user.loginAttempts > 0) {
    update.loginAttempts = 0;
    update.lockUntil = null;
  }
  await prisma.user.update({ where: { id: user.id }, data: update });
  const updatedUser = { ...user, ...update };

  const accessToken = userService.getSignedJwtToken(updatedUser);
  const refreshToken = await userService.generateRefreshToken(updatedUser, req.headers['user-agent']);

  res.cookie('accessToken', accessToken, cookieOptions(ACCESS_TOKEN_MAX_AGE_MS));
  res.cookie('refreshToken', refreshToken, cookieOptions(REFRESH_TOKEN_MAX_AGE_MS));

  res.status(200).json({
    success: true,
    data: {
      expiresIn: 7 * 24 * 60 * 60, // 7 days in seconds
      reactivated,
      user: userService.serializeUser(updatedUser)
    }
  });
});

// @desc    Verify OTP
// @route   POST /api/v1/auth/verify-otp
// @access  Public
const verifyOTP = asyncHandler(async (req, res, next) => {
  const { userId, otp, type } = req.body;

  if (!userId || !otp || !type) {
    return next(new ErrorResponse('User ID, OTP, and type are required', 400));
  }

  const fields = VERIFICATION_FIELDS[type];
  if (!fields) {
    return next(new ErrorResponse('Type must be either email or phone', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (user[fields.verified]) {
    return next(new ErrorResponse(`${type} is already verified`, 400));
  }

  if (user[fields.attempts] >= 5) {
    return next(new ErrorResponse('Too many OTP attempts. Please request a new OTP.', 429));
  }

  if (!user[fields.code] || user[fields.expires] < new Date()) {
    return next(new ErrorResponse('OTP has expired. Please request a new one.', 400));
  }

  if (user[fields.code] !== otp) {
    await prisma.user.update({
      where: { id: user.id },
      data: { [fields.attempts]: { increment: 1 } }
    });
    return next(new ErrorResponse('Invalid OTP', 400));
  }

  const update = {
    [fields.verified]: true,
    [fields.verifiedAt]: new Date(),
    [fields.code]: null,
    [fields.expires]: null,
    [fields.attempts]: 0
  };
  if (type === 'email') update.status = 'active';

  await prisma.user.update({ where: { id: user.id }, data: update });
  const updatedUser = { ...user, ...update };

  // Issue real session tokens (via the shared service, so the refresh token
  // is persisted) rather than one-off jwt.sign calls — the Mongo version
  // signed a refresh token here without ever storing it, so the /refresh
  // endpoint's revocation check would always reject it. Fixed, not reproduced.
  const accessToken = userService.getSignedJwtToken(updatedUser);
  const refreshToken = await userService.generateRefreshToken(updatedUser, req.headers['user-agent']);

  res.cookie('accessToken', accessToken, cookieOptions(ACCESS_TOKEN_MAX_AGE_MS));
  res.cookie('refreshToken', refreshToken, cookieOptions(REFRESH_TOKEN_MAX_AGE_MS));

  res.status(200).json({
    success: true,
    data: {
      message: `${type} verified successfully`,
      verified: true,
      isFullyVerified: userService.isFullyVerified(updatedUser),
      user: {
        id: updatedUser.id,
        fullName: updatedUser.fullName,
        email: updatedUser.email,
        phone: updatedUser.phone,
        role: updatedUser.role,
        isEmailVerified: updatedUser.emailVerified,
        isPhoneVerified: updatedUser.phoneVerified
      }
    }
  });
});

// @desc    Resend OTP
// @route   POST /api/v1/auth/resend-otp
// @access  Public
const resendOTP = asyncHandler(async (req, res, next) => {
  const { userId, type } = req.body;

  if (!userId || !type) {
    return next(new ErrorResponse('User ID and type are required', 400));
  }

  const fields = VERIFICATION_FIELDS[type];
  if (!fields) {
    return next(new ErrorResponse('Type must be either email or phone', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (user[fields.verified]) {
    return next(new ErrorResponse(`${type} is already verified`, 400));
  }

  const RESEND_COOLDOWN_MS = 60 * 1000;
  const lastSentAt = user[fields.lastSentAt];
  if (lastSentAt && Date.now() - lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
    const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - lastSentAt.getTime())) / 1000);
    return next(new ErrorResponse(`Please wait ${waitSeconds} seconds before requesting another OTP`, 429));
  }

  const newOTP = generateOTP();

  await prisma.user.update({
    where: { id: user.id },
    data: {
      [fields.code]: newOTP,
      [fields.expires]: new Date(Date.now() + 10 * 60 * 1000),
      [fields.attempts]: 0,
      [fields.lastSentAt]: new Date()
    }
  });

  try {
    if (type === 'email') {
      await sendEmail({
        to: user.email,
        subject: 'Verify Your Email - Urdu Rent Space',
        template: 'emailVerification',
        data: { fullName: user.fullName, otp: newOTP, expiresIn: '10 minutes' }
      });
    } else {
      await sendSMS({
        to: user.phone,
        message: `Your Urdu Rent Space verification code is: ${newOTP}. Valid for 10 minutes.`
      });
    }
  } catch (error) {
    console.error('Failed to send OTP:', error);
    return next(new ErrorResponse('Failed to send OTP. Please try again.', 500));
  }

  res.status(200).json({
    success: true,
    data: { message: `OTP sent to ${type} successfully`, expiresIn: 10 * 60 }
  });
});

// Which single-role capabilities each `role` enum value grants.
const ROLE_CAPABILITIES = {
  owner: ['owner'],
  borrower: ['borrower'],
  both: ['owner', 'borrower']
};

// @desc    Add a role capability (owner and/or borrower) to the current
//          user's account. Additive/idempotent — never removes a capability
//          the user already has, so e.g. a 'borrower' requesting 'owner'
//          becomes 'both', and requesting a capability already held is a
//          no-op. This is how a user "becomes an owner" (or buyer) after
//          registering with only the other role.
// @route   POST /api/v1/auth/select-role
// @access  Private
const selectRole = asyncHandler(async (req, res, next) => {
  const { role } = req.body;

  if (!role) {
    return next(new ErrorResponse('Role is required', 400));
  }

  if (!ROLE_CAPABILITIES[role]) {
    return next(new ErrorResponse('Invalid role selected', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const previousRole = user.role;
  const capabilities = new Set([...ROLE_CAPABILITIES[previousRole], ...ROLE_CAPABILITIES[role]]);
  const nextRole = capabilities.size === 2 ? 'both' : [...capabilities][0];
  const addedCapability = capabilities.size > ROLE_CAPABILITIES[previousRole].length;

  const data = { role: nextRole };
  // Land the user in the dashboard for the capability they just added.
  if (addedCapability) {
    data.activeMode = ROLE_CAPABILITIES[role].find((r) => !ROLE_CAPABILITIES[previousRole].includes(r));
  }

  const updated = await prisma.user.update({ where: { id: user.id }, data });

  res.status(200).json({
    success: true,
    data: {
      message: addedCapability ? 'Role added successfully' : 'Role unchanged',
      role: updated.role,
      activeMode: updated.activeMode,
      addedCapability
    }
  });
});

// @desc    Refresh access token
// @route   POST /api/v1/auth/refresh
// @access  Public
const refreshToken = asyncHandler(async (req, res, next) => {
  const token = req.cookies.refreshToken || req.body.refreshToken;

  if (!token) {
    return next(new ErrorResponse('Refresh token is required', 401));
  }

  try {
    const decoded = jwt.verify(token, config.JWT_REFRESH_SECRET);
    const user = await prisma.user.findUnique({ where: { id: decoded.id } });

    if (!user) {
      return next(new ErrorResponse('User not found', 404));
    }

    const stored = await prisma.userRefreshToken.findUnique({ where: { token } });
    if (!stored || stored.userId !== user.id) {
      return next(new ErrorResponse('Invalid refresh token', 401));
    }

    const accessToken = userService.getSignedJwtToken(user);
    res.cookie('accessToken', accessToken, cookieOptions(ACCESS_TOKEN_MAX_AGE_MS));

    res.status(200).json({ success: true, data: { expiresIn: 7 * 24 * 60 * 60 } });
  } catch (error) {
    return next(new ErrorResponse('Invalid refresh token', 401));
  }
});

// @desc    Logout user
// @route   POST /api/v1/auth/logout
// @access  Private
const logout = asyncHandler(async (req, res, next) => {
  const token = req.cookies.refreshToken || req.body.refreshToken;

  if (token) {
    await prisma.userRefreshToken.deleteMany({ where: { userId: req.user.id, token } });
  }

  const clearOptions = cookieOptions(CLEAR_COOKIE_MAX_AGE_MS);
  res.cookie('accessToken', 'none', clearOptions);
  res.cookie('refreshToken', 'none', clearOptions);

  res.status(200).json({ success: true, data: { message: 'Logged out successfully' } });
});

// @desc    Forgot password
// @route   POST /api/v1/auth/forgot-password
// @access  Public
const forgotPassword = asyncHandler(async (req, res, next) => {
  const { email } = req.body;

  if (!email) {
    return next(new ErrorResponse('Email is required', 400));
  }

  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    return next(new ErrorResponse('User not found with this email', 404));
  }

  const resetToken = crypto.randomBytes(20).toString('hex');
  const passwordResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');
  const passwordResetExpires = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.user.update({ where: { id: user.id }, data: { passwordResetToken, passwordResetExpires } });

  const resetUrl = `${process.env.FRONTEND_URL}/reset-password/${resetToken}`;

  try {
    await sendEmail({
      to: user.email,
      subject: 'Password Reset Request - Urdu Rent Space',
      template: 'passwordReset',
      data: { fullName: user.fullName, resetUrl, expiresIn: '10 minutes' }
    });

    res.status(200).json({ success: true, data: { message: 'Password reset email sent successfully' } });
  } catch (error) {
    console.error('Failed to send password reset email:', error);

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordResetToken: null, passwordResetExpires: null }
    });

    return next(new ErrorResponse('Email could not be sent', 500));
  }
});

// @desc    Reset password
// @route   POST /api/v1/auth/reset-password
// @access  Public
const resetPassword = asyncHandler(async (req, res, next) => {
  const { token, newPassword } = req.body;

  if (!token || !newPassword) {
    return next(new ErrorResponse('Token and new password are required', 400));
  }

  if (newPassword.length < 8) {
    return next(new ErrorResponse('Password must be at least 8 characters', 400));
  }

  const passwordResetToken = crypto.createHash('sha256').update(token).digest('hex');

  const user = await prisma.user.findFirst({
    where: { passwordResetToken, passwordResetExpires: { gt: new Date() } }
  });

  if (!user) {
    return next(new ErrorResponse('Invalid or expired token', 400));
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        password: await userService.hashPassword(newPassword),
        passwordResetToken: null,
        passwordResetExpires: null,
        passwordChangedAt: new Date()
      }
    }),
    // Clear all refresh tokens (force re-login everywhere)
    prisma.userRefreshToken.deleteMany({ where: { userId: user.id } })
  ]);

  res.status(200).json({
    success: true,
    data: { message: 'Password reset successfully. Please login with your new password.' }
  });
});

// @desc    Get current user
// @route   GET /api/v1/auth/me
// @access  Private
const getMe = asyncHandler(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  res.status(200).json({ success: true, data: userService.serializeUser(user) });
});

// @desc    Change password (for logged-in users)
// @route   POST /api/v1/auth/change-password
// @access  Private
const changePassword = asyncHandler(async (req, res, next) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return next(new ErrorResponse('Current password and new password are required', 400));
  }

  if (newPassword.length < 8) {
    return next(new ErrorResponse('New password must be at least 8 characters', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const isMatch = await userService.matchPassword(currentPassword, user.password);

  if (!isMatch) {
    return next(new ErrorResponse('Current password is incorrect', 401));
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { password: await userService.hashPassword(newPassword), passwordChangedAt: new Date() }
  });

  res.status(200).json({ success: true, data: { message: 'Password changed successfully' } });
});

// @desc    Delete user account
// @route   DELETE /api/v1/auth/delete-account
// @access  Private
const deleteAccount = asyncHandler(async (req, res, next) => {
  const { password } = req.body;

  if (!password) {
    return next(new ErrorResponse('Password is required to delete account', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const isMatch = await userService.matchPassword(password, user.password);

  if (!isMatch) {
    return next(new ErrorResponse('Password is incorrect', 401));
  }

  // Soft delete, not a hard row delete: the user has FK-referenced history
  // (bookings, payments, reviews, ...) that must survive for the other party
  // to that history, and `status: 'deleted'` already exists for exactly this
  // — the Mongo version called findByIdAndDelete() here, which Postgres's
  // foreign-key constraints would now correctly reject anyway.
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { status: 'deleted', passwordResetToken: null, passwordResetExpires: null }
    }),
    prisma.userRefreshToken.deleteMany({ where: { userId: user.id } })
  ]);

  const clearOptions = cookieOptions(CLEAR_COOKIE_MAX_AGE_MS);
  res.cookie('accessToken', 'none', clearOptions);
  res.cookie('refreshToken', 'none', clearOptions);

  res.status(200).json({ success: true, data: { message: 'Account deleted successfully' } });
});

// @desc    Deactivate account (reversible — distinct from delete). Logging
//          back in reactivates it automatically, see login() below. See
//          docs/redesign/10-settings.md.
// @route   POST /api/v1/auth/deactivate-account
// @access  Private
const deactivateAccount = asyncHandler(async (req, res, next) => {
  const { password } = req.body;

  if (!password) {
    return next(new ErrorResponse('Password is required to deactivate account', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const isMatch = await userService.matchPassword(password, user.password);
  if (!isMatch) {
    return next(new ErrorResponse('Password is incorrect', 401));
  }

  await prisma.user.update({ where: { id: user.id }, data: { status: 'deactivated' } });

  const clearOptions = cookieOptions(CLEAR_COOKIE_MAX_AGE_MS);
  res.cookie('accessToken', 'none', clearOptions);
  res.cookie('refreshToken', 'none', clearOptions);

  res.status(200).json({
    success: true,
    data: { message: 'Account deactivated. Log back in any time to reactivate it.' }
  });
});

// @desc    Setup 2FA - Generate secret and QR code
// @route   POST /api/v1/auth/2fa/setup
// @access  Private
const setup2FA = asyncHandler(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (user.twoFactorEnabled) {
    return next(new ErrorResponse('2FA is already enabled', 400));
  }

  const secret = speakeasy.generateSecret({ name: `UrduRentSpace:${user.email}`, length: 20 });

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false, twoFactorSecret: secret.base32 } }),
    prisma.userTwoFactorBackupCode.deleteMany({ where: { userId: user.id } })
  ]);

  const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

  res.status(200).json({
    success: true,
    data: {
      secret: secret.base32,
      qrCode: qrCodeUrl,
      message: 'Scan the QR code with your authenticator app, then verify with a code'
    }
  });
});

const generateBackupCodes = () => Array.from({ length: 10 }, () => ({
  code: crypto.randomBytes(4).toString('hex').toUpperCase(),
  used: false
}));

// @desc    Verify and enable 2FA
// @route   POST /api/v1/auth/2fa/verify
// @access  Private
const verify2FA = asyncHandler(async (req, res, next) => {
  const { token } = req.body;

  if (!token) {
    return next(new ErrorResponse('Verification token is required', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (!user.twoFactorSecret) {
    return next(new ErrorResponse('Please setup 2FA first', 400));
  }

  if (user.twoFactorEnabled) {
    return next(new ErrorResponse('2FA is already enabled', 400));
  }

  const verified = speakeasy.totp.verify({ secret: user.twoFactorSecret, encoding: 'base32', token, window: 2 });

  if (!verified) {
    return next(new ErrorResponse('Invalid verification code', 400));
  }

  const backupCodes = generateBackupCodes();

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true, twoFactorEnabledAt: new Date() } }),
    prisma.userTwoFactorBackupCode.createMany({ data: backupCodes.map((bc) => ({ ...bc, userId: user.id })) })
  ]);

  res.status(200).json({
    success: true,
    data: { message: '2FA enabled successfully', backupCodes: backupCodes.map((bc) => bc.code) }
  });
});

// @desc    Disable 2FA
// @route   POST /api/v1/auth/2fa/disable
// @access  Private
const disable2FA = asyncHandler(async (req, res, next) => {
  const { password, token } = req.body;

  if (!password) {
    return next(new ErrorResponse('Password is required', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (!user.twoFactorEnabled) {
    return next(new ErrorResponse('2FA is not enabled', 400));
  }

  const isMatch = await userService.matchPassword(password, user.password);
  if (!isMatch) {
    return next(new ErrorResponse('Password is incorrect', 401));
  }

  if (token) {
    const verified = speakeasy.totp.verify({ secret: user.twoFactorSecret, encoding: 'base32', token, window: 2 });
    if (!verified) {
      return next(new ErrorResponse('Invalid 2FA code', 400));
    }
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorEnabledAt: null }
    }),
    prisma.userTwoFactorBackupCode.deleteMany({ where: { userId: user.id } })
  ]);

  res.status(200).json({ success: true, data: { message: '2FA disabled successfully' } });
});

// @desc    Get 2FA status
// @route   GET /api/v1/auth/2fa/status
// @access  Private
const get2FAStatus = asyncHandler(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const backupCodesRemaining = await prisma.userTwoFactorBackupCode.count({
    where: { userId: user.id, used: false }
  });

  res.status(200).json({
    success: true,
    data: {
      enabled: user.twoFactorEnabled,
      enabledAt: user.twoFactorEnabledAt,
      backupCodesRemaining
    }
  });
});

// @desc    Regenerate backup codes
// @route   POST /api/v1/auth/2fa/backup-codes
// @access  Private
const regenerateBackupCodes = asyncHandler(async (req, res, next) => {
  const { password } = req.body;

  if (!password) {
    return next(new ErrorResponse('Password is required', 400));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  if (!user.twoFactorEnabled) {
    return next(new ErrorResponse('2FA is not enabled', 400));
  }

  const isMatch = await userService.matchPassword(password, user.password);
  if (!isMatch) {
    return next(new ErrorResponse('Password is incorrect', 401));
  }

  const backupCodes = generateBackupCodes();

  await prisma.$transaction([
    prisma.userTwoFactorBackupCode.deleteMany({ where: { userId: user.id } }),
    prisma.userTwoFactorBackupCode.createMany({ data: backupCodes.map((bc) => ({ ...bc, userId: user.id })) })
  ]);

  res.status(200).json({
    success: true,
    data: { message: 'Backup codes regenerated', backupCodes: backupCodes.map((bc) => bc.code) }
  });
});

module.exports = {
  register,
  login,
  verifyOTP,
  resendOTP,
  selectRole,
  refreshToken,
  logout,
  forgotPassword,
  resetPassword,
  getMe,
  changePassword,
  deleteAccount,
  deactivateAccount,
  setup2FA,
  verify2FA,
  disable2FA,
  get2FAStatus,
  regenerateBackupCodes
};
