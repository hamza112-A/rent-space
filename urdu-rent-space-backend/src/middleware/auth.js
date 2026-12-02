const jwt = require('jsonwebtoken');
const asyncHandler = require('./asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const prisma = require('../config/prisma');
const userService = require('../services/userService');
const config = require('../config/env');

const getTokenFromRequest = (req) => {
  if (req.cookies.accessToken && req.cookies.accessToken !== 'none') {
    return req.cookies.accessToken;
  }
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    return req.headers.authorization.split(' ')[1];
  }
  return undefined;
};

// Protect routes - verify JWT token
const protect = asyncHandler(async (req, res, next) => {
  const token = getTokenFromRequest(req);

  if (!token) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    const user = await prisma.user.findUnique({ where: { id: decoded.id } });

    if (!user) {
      return next(new ErrorResponse('No user found with this token', 404));
    }

    if (user.status !== 'active') {
      return next(new ErrorResponse('Account is not active', 403));
    }

    if (userService.changedPasswordAfter(user, decoded.iat)) {
      return next(new ErrorResponse('User recently changed password. Please log in again.', 401));
    }

    userService.updateLastActive(user.id);

    req.user = user;
    next();
  } catch (error) {
    console.error('Token verification error:', error);
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }
});

// Grant access to specific roles
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ErrorResponse('Not authorized to access this route', 401));
    }

    const hasRequiredRole = roles.some(role => {
      if (role === 'superadmin') return req.user.isSuperAdmin;
      if (role === 'admin') return req.user.isAdmin || req.user.isSuperAdmin;
      return req.user.role === role;
    });

    if (!hasRequiredRole) {
      return next(new ErrorResponse(`User role ${req.user.role} is not authorized to access this route`, 403));
    }

    next();
  };
};

// Owner only access (can create listings, manage rentals)
// Roles: 'owner' or 'both' can access
const ownerOnly = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  const allowedRoles = ['owner', 'both'];
  if (!allowedRoles.includes(req.user.role) && !req.user.isAdmin) {
    return next(new ErrorResponse('Only owners can perform this action. Please update your account role to become an owner.', 403));
  }

  next();
};

// Borrower only access (can book/rent items)
// Roles: 'borrower' or 'both' can access
const borrowerOnly = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  const allowedRoles = ['borrower', 'both'];
  if (!allowedRoles.includes(req.user.role) && !req.user.isAdmin) {
    return next(new ErrorResponse('Only borrowers can perform this action.', 403));
  }

  next();
};

// Admin only access
const adminOnly = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  if (!req.user.isAdmin) {
    return next(new ErrorResponse('Admin access required', 403));
  }

  next();
};

// Super admin only access
const superAdminOnly = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  if (!req.user.isSuperAdmin) {
    return next(new ErrorResponse('Super admin access required', 403));
  }

  next();
};

// Grant access to specific granular admin roles (see docs/redesign/11-admin-panel.md).
// 'superadmin' always passes, regardless of which roles are listed, since it
// has full access by definition.
const requireAdminRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ErrorResponse('Not authorized to access this route', 401));
    }

    if (req.user.adminRole === 'superadmin' || req.user.isSuperAdmin) {
      return next();
    }

    if (!roles.includes(req.user.adminRole)) {
      return next(new ErrorResponse('You do not have permission to access this admin area', 403));
    }

    next();
  };
};

// Verify email is verified
const requireEmailVerification = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  if (!req.user.emailVerified) {
    return next(new ErrorResponse('Email verification required to access this route', 403));
  }

  next();
};

// Verify phone is verified
const requirePhoneVerification = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  if (!req.user.phoneVerified) {
    return next(new ErrorResponse('Phone verification required to access this route', 403));
  }

  next();
};

// Verify full verification (email + phone + ID)
const requireFullVerification = (req, res, next) => {
  if (!req.user) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  if (!userService.isFullyVerified(req.user)) {
    return next(new ErrorResponse('Full account verification required to access this route', 403));
  }

  next();
};

// Check subscription status
const requireSubscription = (planType = 'pro') => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ErrorResponse('Not authorized to access this route', 401));
    }

    if (req.user.subscriptionPlan !== planType || req.user.subscriptionStatus !== 'active') {
      return next(new ErrorResponse(`${planType} subscription required to access this route`, 403));
    }

    if (req.user.subscriptionEndDate && req.user.subscriptionEndDate < new Date()) {
      return next(new ErrorResponse('Subscription has expired', 403));
    }

    next();
  };
};

// Rate limiting for specific users
const userRateLimit = (maxRequests = 100, windowMs = 15 * 60 * 1000) => {
  const requests = new Map();

  return (req, res, next) => {
    if (!req.user) {
      return next();
    }

    const userId = req.user.id;
    const now = Date.now();
    const windowStart = now - windowMs;

    let userRequests = requests.get(userId) || [];
    userRequests = userRequests.filter(timestamp => timestamp > windowStart);

    if (userRequests.length >= maxRequests) {
      return next(new ErrorResponse('Too many requests. Please try again later.', 429));
    }

    userRequests.push(now);
    requests.set(userId, userRequests);

    next();
  };
};

// Optional authentication (doesn't fail if no token)
const optionalAuth = asyncHandler(async (req, res, next) => {
  const token = getTokenFromRequest(req);

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    const user = await prisma.user.findUnique({ where: { id: decoded.id } });

    if (user && user.status === 'active' && !userService.changedPasswordAfter(user, decoded.iat)) {
      req.user = user;
      userService.updateLastActive(user.id);
    }
  } catch (error) {
    console.log('Optional auth token verification failed:', error.message);
  }

  next();
});

module.exports = {
  protect,
  authorize,
  ownerOnly,
  borrowerOnly,
  adminOnly,
  superAdminOnly,
  requireAdminRole,
  requireEmailVerification,
  requirePhoneVerification,
  requireFullVerification,
  requireSubscription,
  userRateLimit,
  optionalAuth
};
