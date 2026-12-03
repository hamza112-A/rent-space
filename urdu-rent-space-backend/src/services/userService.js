const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prisma = require('../config/prisma');
const config = require('../config/env');

// Ported from the Mongoose User model's pre-save hashing hook — callers
// must hash before any create/update that sets `password`, since there is
// no Prisma middleware hook doing this implicitly.
const hashPassword = async (plainPassword) => {
  const rounds = parseInt(process.env.BCRYPT_ROUNDS, 10) || 12;
  const salt = await bcrypt.genSalt(rounds);
  return bcrypt.hash(plainPassword, salt);
};

const matchPassword = (enteredPassword, passwordHash) => bcrypt.compare(enteredPassword, passwordHash);

const getSignedJwtToken = (user) => jwt.sign(
  { id: user.id, email: user.email, role: user.role, isAdmin: user.isAdmin },
  config.JWT_SECRET,
  { expiresIn: config.JWT_EXPIRES_IN }
);

// Signs a refresh token and persists it to user_refresh_tokens — the Mongo
// version pushed to an embedded array and relied on the caller to .save();
// here the insert is the save.
const generateRefreshToken = async (user, deviceInfo = 'Unknown Device') => {
  // `jti` guarantees uniqueness even when two tokens are issued for the same
  // user within the same second (iat has only second-granularity) — without
  // it, back-to-back issuances sign byte-identical JWTs and collide on the
  // column's unique constraint.
  const jti = crypto.randomUUID();
  const refreshToken = jwt.sign({ id: user.id, jti }, config.JWT_REFRESH_SECRET, { expiresIn: config.JWT_REFRESH_EXPIRES_IN });

  await prisma.userRefreshToken.create({
    data: {
      userId: user.id,
      token: refreshToken,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      deviceInfo
    }
  });

  return refreshToken;
};

const changedPasswordAfter = (user, jwtTimestamp) => {
  if (!user.passwordChangedAt) return false;
  const changedTimestamp = Math.floor(user.passwordChangedAt.getTime() / 1000);
  return jwtTimestamp < changedTimestamp;
};

const isLocked = (user) => !!(user.lockUntil && user.lockUntil > new Date());

const isFullyVerified = (user) => user.emailVerified && user.phoneVerified && user.identityVerified && user.biometricVerified;

const isVerified = (user) => user.emailVerified || user.phoneVerified || user.identityVerified || user.biometricVerified;

const verificationLevel = (user) => {
  let level = 0;
  if (user.emailVerified) level++;
  if (user.phoneVerified) level++;
  if (user.identityVerified) level++;
  if (user.biometricVerified) level++;

  if (level === 4) return 'Fully Verified';
  if (level >= 2) return 'Verified';
  if (level === 1) return 'Basic';
  return 'Unverified';
};

// Mirrors the Mongoose incLoginAttempts/resetLoginAttempts atomic updates.
const incLoginAttempts = async (user) => {
  if (user.lockUntil && user.lockUntil < new Date()) {
    return prisma.user.update({ where: { id: user.id }, data: { lockUntil: null, loginAttempts: 1 } });
  }

  const data = { loginAttempts: { increment: 1 } };
  if (user.loginAttempts + 1 >= 5 && !isLocked(user)) {
    data.lockUntil = new Date(Date.now() + 2 * 60 * 60 * 1000);
  }
  return prisma.user.update({ where: { id: user.id }, data });
};

const resetLoginAttempts = (user) => prisma.user.update({
  where: { id: user.id },
  data: { loginAttempts: 0, lockUntil: null }
});

// Fire-and-forget in callers, same as the Mongo version — but always
// catch so a transient DB error on this non-critical write never becomes an
// unhandledRejection (which the process-wide shutdown handler treats as fatal).
const updateLastActive = (userId) => prisma.user.update({
  where: { id: userId },
  data: { lastActive: new Date() }
}).catch((err) => console.error('Failed to update lastActive:', err.message));

// Re-nests the flat Postgres row back into the shape the frontend already
// expects from the old Mongo document (verification/location/subscription/
// stats/rating/ownerProfile/buyerProfile/preferences as nested objects).
// Keeping the API response contract stable is cheaper than migrating every
// frontend consumer in lockstep with the DB schema.
const serializeUser = (user) => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email,
  phone: user.phone,
  role: user.role,
  activeMode: user.activeMode,
  accountType: user.accountType,
  isAdmin: user.isAdmin,
  isSuperAdmin: user.isSuperAdmin,
  adminRole: user.adminRole,
  avatar: { public_id: user.avatarPublicId, url: user.avatarUrl },
  bio: user.bio,
  dateOfBirth: user.dateOfBirth,
  gender: user.gender,
  languages: user.languages,
  verification: {
    email: {
      verified: user.emailVerified,
      verifiedAt: user.emailVerifiedAt,
      attempts: user.emailVerificationAttempts,
      lastSentAt: user.emailVerificationLastSent
    },
    phone: {
      verified: user.phoneVerified,
      verifiedAt: user.phoneVerifiedAt,
      attempts: user.phoneVerificationAttempts,
      lastSentAt: user.phoneVerificationLastSent
    },
    identity: {
      verified: user.identityVerified,
      verifiedAt: user.identityVerifiedAt,
      status: user.identityStatus,
      documentType: user.identityDocumentType,
      documentNumber: user.identityDocumentNumber,
      rejectionReason: user.identityRejectionReason
    },
    biometric: {
      verified: user.biometricVerified,
      verifiedAt: user.biometricVerifiedAt,
      status: user.biometricStatus,
      rejectionReason: user.biometricRejectionReason
    }
  },
  location: {
    address: user.locationAddress,
    city: user.locationCity,
    area: user.locationArea,
    coordinates: user.locationLng != null && user.locationLat != null ? [user.locationLng, user.locationLat] : undefined
  },
  subscription: {
    plan: user.subscriptionPlan,
    status: user.subscriptionStatus,
    startDate: user.subscriptionStartDate,
    endDate: user.subscriptionEndDate,
    autoRenew: user.subscriptionAutoRenew,
    paymentMethod: user.subscriptionPaymentMethod,
    maxListings: user.subscriptionMaxListings,
    listingDuration: user.subscriptionListingDurationHrs,
    commissionRate: user.subscriptionCommissionRate,
    featuredCredits: {
      total: user.featuredCreditsTotal,
      used: user.featuredCreditsUsed,
      resetAt: user.featuredCreditsResetAt
    },
    features: {
      prioritySupport: user.featurePrioritySupport,
      enhancedVisibility: user.featureEnhancedVisibility,
      analytics: user.featureAnalytics,
      featuredBadge: user.featureFeaturedBadge,
      topVisibility: user.featureTopVisibility,
      storefront: user.featureStorefront,
      teamAccounts: user.featureTeamAccounts
    }
  },
  storefront: {
    enabled: user.storefrontEnabled,
    slug: user.storefrontSlug,
    name: user.storefrontName,
    tagline: user.storefrontTagline,
    description: user.storefrontDescription,
    logoUrl: user.storefrontLogoUrl,
    bannerUrl: user.storefrontBannerUrl
  },
  stats: {
    totalListings: user.statsTotalListings,
    activeListings: user.statsActiveListings,
    totalBookings: user.statsTotalBookings,
    completedBookings: user.statsCompletedBookings,
    totalEarnings: user.statsTotalEarnings,
    totalSpent: user.statsTotalSpent,
    profileViews: user.statsProfileViews
  },
  rating: { average: user.ratingAverage, count: user.ratingCount },
  ownerProfile: {
    rating: { average: user.ownerRatingAverage, count: user.ownerRatingCount },
    stats: {
      totalListings: user.ownerTotalListings,
      activeListings: user.ownerActiveListings,
      completedBookings: user.ownerCompletedBookings,
      totalEarnings: user.ownerTotalEarnings
    },
    onboardingCompletedAt: user.ownerOnboardingCompletedAt
  },
  buyerProfile: {
    rating: { average: user.buyerRatingAverage, count: user.buyerRatingCount },
    stats: {
      totalBookings: user.buyerTotalBookings,
      completedBookings: user.buyerCompletedBookings,
      totalSpent: user.buyerTotalSpent
    },
    onboardingCompletedAt: user.buyerOnboardingCompletedAt
  },
  responseRate: user.responseRate,
  responseTime: user.responseTime,
  preferences: {
    language: user.prefLanguage,
    currency: user.prefCurrency,
    notifications: {
      email: user.prefNotifyEmail,
      sms: user.prefNotifySms,
      push: user.prefNotifyPush,
      marketing: user.prefNotifyMarketing
    },
    privacy: {
      showPhone: user.prefPrivacyShowPhone,
      showEmail: user.prefPrivacyShowEmail,
      showLocation: user.prefPrivacyShowLocation
    }
  },
  twoFactorAuth: { enabled: user.twoFactorEnabled, enabledAt: user.twoFactorEnabledAt },
  status: user.status,
  suspensionReason: user.suspensionReason,
  suspensionExpires: user.suspensionExpires,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
  isFullyVerified: isFullyVerified(user),
  isVerified: isVerified(user),
  verificationLevel: verificationLevel(user)
});

module.exports = {
  hashPassword,
  matchPassword,
  getSignedJwtToken,
  generateRefreshToken,
  changedPasswordAfter,
  isLocked,
  isFullyVerified,
  isVerified,
  verificationLevel,
  incLoginAttempts,
  resetLoginAttempts,
  updateLastActive,
  serializeUser
};
