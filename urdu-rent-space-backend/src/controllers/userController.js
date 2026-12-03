const crypto = require('crypto');
const prisma = require('../config/prisma');
const userService = require('../services/userService');
const { uploadToCloudinary, deleteFromCloudinary } = require('../services/uploadService');
const { validateInput } = require('../utils/validation');
const { getPlan, SUBSCRIPTION_PLANS } = require('../config/subscriptionPlans');
const asyncHandler = require('../middleware/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');

// @desc    Get user profile
// @route   GET /api/v1/users/profile
// @access  Private
const getProfile = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  res.status(200).json({
    success: true,
    data: userService.serializeUser(user)
  });
});

// @desc    Update user profile
// @route   PATCH /api/v1/users/profile
// @access  Private
const updateProfile = asyncHandler(async (req, res, next) => {
  const { fullName, bio, phone, location, preferences, activeMode, completeRoleOnboarding } = req.body;

  // Which dashboard ('owner'/'borrower') a 'both' user wants to see by
  // default — a single-role user can't switch away from their only role.
  if (activeMode !== undefined) {
    if (!['owner', 'borrower'].includes(activeMode)) {
      return next(new ErrorResponse('Invalid active mode', 400));
    }

    const currentUser = await prisma.user.findUnique({ where: { id: req.user.id }, select: { role: true } });
    const allowedModes = currentUser.role === 'both' ? ['owner', 'borrower'] : [currentUser.role];

    if (!allowedModes.includes(activeMode)) {
      return next(new ErrorResponse('You do not have that role on your account', 403));
    }
  }

  // Marks the one-time role-onboarding modal as seen for that role, so it
  // doesn't reappear on the next login.
  if (completeRoleOnboarding !== undefined && !['owner', 'borrower'].includes(completeRoleOnboarding)) {
    return next(new ErrorResponse('Invalid role', 400));
  }

  // Validate input
  const validation = validateInput({
    fullName: { value: fullName, rules: ['string', 'max:100'] },
    bio: { value: bio, rules: ['string', 'max:500'] },
    phone: { value: phone, rules: ['phone'] }
  });

  if (!validation.isValid) {
    return next(new ErrorResponse('Validation failed', 400, validation.errors));
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  // Handle avatar upload if provided
  let avatarData = null;
  if (req.file) {
    try {
      // Delete old avatar if exists
      if (user.avatarPublicId) {
        try {
          await deleteFromCloudinary(user.avatarPublicId);
        } catch (deleteError) {
          console.warn('Failed to delete old avatar:', deleteError.message);
        }
      }

      // Upload new avatar
      const result = await uploadToCloudinary(req.file.buffer, {
        folder: 'avatars',
        width: 300,
        height: 300,
        crop: 'fill',
        resource_type: 'image'
      });

      avatarData = { publicId: result.public_id, url: result.secure_url };
    } catch (error) {
      console.error('Avatar upload error:', error);
      return next(new ErrorResponse(`Avatar upload failed: ${error.message}`, 500));
    }
  }

  // Update user fields
  const updateData = {
    ...(fullName && { fullName }),
    ...(bio && { bio }),
    ...(phone && { phone }),
    ...(activeMode !== undefined && { activeMode }),
    ...(completeRoleOnboarding === 'owner' && { ownerOnboardingCompletedAt: new Date() }),
    ...(completeRoleOnboarding === 'borrower' && { buyerOnboardingCompletedAt: new Date() }),
    ...(avatarData && { avatarPublicId: avatarData.publicId, avatarUrl: avatarData.url })
  };

  if (location) {
    if (location.address !== undefined) updateData.locationAddress = location.address;
    if (location.city !== undefined) updateData.locationCity = location.city;
    if (location.area !== undefined) updateData.locationArea = location.area;
    if (location.coordinates !== undefined) {
      updateData.locationLng = location.coordinates?.[0];
      updateData.locationLat = location.coordinates?.[1];
    }
  }

  if (preferences) {
    if (preferences.language !== undefined) updateData.prefLanguage = preferences.language;
    if (preferences.currency !== undefined) updateData.prefCurrency = preferences.currency;
    if (preferences.notifications?.email !== undefined) updateData.prefNotifyEmail = preferences.notifications.email;
    if (preferences.notifications?.sms !== undefined) updateData.prefNotifySms = preferences.notifications.sms;
    if (preferences.notifications?.push !== undefined) updateData.prefNotifyPush = preferences.notifications.push;
    if (preferences.notifications?.marketing !== undefined) updateData.prefNotifyMarketing = preferences.notifications.marketing;
    if (preferences.privacy?.showPhone !== undefined) updateData.prefPrivacyShowPhone = preferences.privacy.showPhone;
    if (preferences.privacy?.showEmail !== undefined) updateData.prefPrivacyShowEmail = preferences.privacy.showEmail;
    if (preferences.privacy?.showLocation !== undefined) updateData.prefPrivacyShowLocation = preferences.privacy.showLocation;
  }

  const updatedUser = await prisma.user.update({ where: { id: req.user.id }, data: updateData });

  res.status(200).json({
    success: true,
    data: userService.serializeUser(updatedUser)
  });
});

// @desc    Get user statistics
// @route   GET /api/v1/users/stats
// @access  Private
const getUserStats = asyncHandler(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const matchField = user.role === 'owner' ? 'ownerId' : 'renterId';

  const [totalListings, activeListings, listingTotalsAgg, totalBookings, completedBookings, cancelledBookings, totalSpentAgg] =
    await Promise.all([
      prisma.listing.count({ where: { ownerId: user.id } }),
      prisma.listing.count({ where: { ownerId: user.id, status: 'active' } }),
      prisma.listing.aggregate({ where: { ownerId: user.id }, _sum: { statsViews: true, statsFavorites: true } }),
      prisma.booking.count({ where: { [matchField]: user.id } }),
      prisma.booking.count({ where: { [matchField]: user.id, status: 'completed' } }),
      prisma.booking.count({ where: { [matchField]: user.id, status: 'cancelled' } }),
      prisma.booking.aggregate({ where: { [matchField]: user.id, paymentStatus: 'paid' }, _sum: { pricingTotalAmount: true } })
    ]);

  const stats = {
    totalListings,
    activeListings,
    totalEarnings: user.statsTotalEarnings,
    profileViews: user.statsProfileViews,
    totalViews: Number(listingTotalsAgg._sum.statsViews || 0),
    totalFavorites: Number(listingTotalsAgg._sum.statsFavorites || 0),
    totalBookings,
    completedBookings,
    cancelledBookings,
    totalSpent: totalSpentAgg._sum.pricingTotalAmount || 0
  };

  res.status(200).json({
    success: true,
    data: stats
  });
});

// @desc    Get aggregated dashboard overview (action items, this-month
//          summary, plan status, recent activity) for the current user's
//          role — one call instead of the client stitching together 4-5.
//          See docs/redesign/03-overview-tab.md.
// @route   GET /api/v1/users/dashboard-overview
// @access  Private
const getDashboardOverview = asyncHandler(async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  const userId = user.id;
  const isOwner = user.role === 'owner' || user.role === 'both';
  const isBorrower = user.role === 'borrower' || user.role === 'both';

  const now = new Date();
  const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const overview = {};

  if (isOwner) {
    const netEarningsOf = (sum) => Number(sum.amountSubtotal || 0) - Number(sum.amountCommission || 0);

    const [
      pendingBookings,
      openDisputes,
      expiringListings,
      unreadAgg,
      activeListingsCount,
      monthBookingsCreated,
      monthBookingsCompleted,
      netEarningsAgg,
      totalViewsAgg,
      recentBookingsForActivity,
      recentPayouts,
      recentReviews
    ] = await Promise.all([
      prisma.booking.count({ where: { ownerId: userId, status: 'pending' } }),
      prisma.dispute.count({ where: { complainantId: userId, status: { notIn: ['resolved', 'closed'] } } }),
      prisma.listing.count({ where: { ownerId: userId, status: 'active', expiresAt: { gte: now, lte: sevenDaysFromNow } } }),
      prisma.conversationUnreadCount.aggregate({ where: { userId }, _sum: { count: true } }),
      prisma.listing.count({ where: { ownerId: userId, status: 'active' } }),
      prisma.booking.count({ where: { ownerId: userId, createdAt: { gte: thisMonthStart } } }),
      prisma.booking.count({ where: { ownerId: userId, status: 'completed', completedAt: { gte: thisMonthStart } } }),
      prisma.payment.aggregate({
        where: { payeeId: userId, status: 'completed', createdAt: { gte: thisMonthStart } },
        _sum: { amountSubtotal: true, amountCommission: true }
      }),
      prisma.listing.aggregate({ where: { ownerId: userId }, _sum: { statsViews: true } }),
      prisma.booking.findMany({
        where: { ownerId: userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { listing: { select: { title: true } }, renter: { select: { fullName: true } } }
      }),
      prisma.payout.findMany({ where: { userId, status: 'paid' }, orderBy: { processedAt: 'desc' }, take: 5 }),
      prisma.review.findMany({
        where: { revieweeId: userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { reviewer: { select: { fullName: true } } }
      })
    ]);

    const unreadMessages = unreadAgg._sum.count || 0;

    const plan = getPlan(user.subscriptionPlan);
    const monthlyEarnings = netEarningsOf(netEarningsAgg._sum);
    const totalViews = Number(totalViewsAgg._sum.statsViews || 0);
    // Approximate: view counts are cumulative (not bucketed by month), so this
    // reads as "this month's inquiries against all-time listing views," not a
    // strict monthly funnel. Good enough as a directional signal.
    const conversionRate = totalViews > 0
      ? Math.round((monthBookingsCreated / totalViews) * 1000) / 10
      : 0;

    const planOrder = ['free', 'plus', 'pro', 'business'];
    const currentPlanIndex = planOrder.indexOf(plan.id);
    let upgradeNudge = null;
    if (currentPlanIndex !== -1 && currentPlanIndex < planOrder.length - 1 && monthlyEarnings > 0) {
      const nextPlan = SUBSCRIPTION_PLANS[planOrder[currentPlanIndex + 1]];
      const grossSubtotal = monthlyEarnings / (1 - plan.commissionRate);
      const estimatedMonthlySavings = Math.round(
        grossSubtotal * plan.commissionRate - grossSubtotal * nextPlan.commissionRate
      );
      if (estimatedMonthlySavings > 0) {
        upgradeNudge = {
          nextPlan: nextPlan.id,
          nextPlanName: nextPlan.name,
          estimatedMonthlySavings
        };
      }
    }

    const activity = [];
    recentBookingsForActivity.forEach((b) => activity.push({
      type: 'booking',
      message: `${b.renter?.fullName || 'A renter'} ${b.status === 'completed' ? 'completed a rental of' : 'requested to book'} "${b.listing?.title || 'your listing'}"`,
      date: b.completedAt || b.createdAt
    }));
    recentPayouts.forEach((p) => activity.push({
      type: 'payout',
      message: `Payout of PKR ${Number(p.amount).toLocaleString()} sent`,
      date: p.processedAt || p.requestedAt
    }));
    recentReviews.forEach((r) => activity.push({
      type: 'review',
      message: `${r.reviewer?.fullName || 'Someone'} left a ${r.rating}-star review`,
      date: r.createdAt
    }));
    activity.sort((a, b) => new Date(b.date) - new Date(a.date));

    overview.owner = {
      actionNeeded: {
        pendingBookings,
        unreadMessages,
        openDisputes,
        expiringListings,
        verificationLevel: userService.verificationLevel(user)
      },
      thisMonth: {
        earnings: monthlyEarnings,
        bookingsCompleted: monthBookingsCompleted,
        newInquiries: monthBookingsCreated,
        conversionRate
      },
      plan: {
        id: plan.id,
        name: plan.name,
        listingsUsed: activeListingsCount,
        maxListings: plan.maxListings,
        atListingLimit: plan.maxListings !== -1 && activeListingsCount >= plan.maxListings,
        featuredCredits: {
          total: user.featuredCreditsTotal,
          used: user.featuredCreditsUsed,
          resetAt: user.featuredCreditsResetAt
        },
        commissionRate: user.subscriptionCommissionRate,
        upgradeNudge
      },
      recentActivity: activity.slice(0, 10)
    };
  }

  if (isBorrower) {
    const [upcomingBookingsRaw, activeConversationsNeedingReply, savedFavorites] = await Promise.all([
      prisma.booking.findMany({
        where: { renterId: userId, status: 'approved', startDate: { gte: now } },
        orderBy: { startDate: 'asc' },
        take: 5,
        include: {
          listing: {
            select: {
              title: true,
              images: { orderBy: { order: 'asc' } },
              locationAddress: true,
              locationArea: true,
              locationCity: true
            }
          }
        }
      }),
      prisma.conversationUnreadCount.count({ where: { userId, count: { gt: 0 } } }),
      prisma.userFavorite.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 6,
        include: {
          listing: {
            select: {
              id: true,
              title: true,
              status: true,
              pricingHourly: true,
              pricingDaily: true,
              pricingWeekly: true,
              pricingMonthly: true,
              pricingCurrency: true,
              images: { orderBy: { order: 'asc' } }
            }
          }
        }
      })
    ]);

    const upcomingBookings = upcomingBookingsRaw.map((b) => ({
      id: b.id,
      bookingId: b.bookingId,
      startDate: b.startDate,
      endDate: b.endDate,
      listing: {
        title: b.listing?.title,
        images: b.listing?.images,
        location: { address: b.listing?.locationAddress, area: b.listing?.locationArea, city: b.listing?.locationCity }
      }
    }));

    const savedListings = savedFavorites.map((f) => ({
      id: f.listing.id,
      title: f.listing.title,
      status: f.listing.status,
      pricing: {
        hourly: f.listing.pricingHourly,
        daily: f.listing.pricingDaily,
        weekly: f.listing.pricingWeekly,
        monthly: f.listing.pricingMonthly,
        currency: f.listing.pricingCurrency
      },
      images: f.listing.images
    }));

    overview.borrower = {
      upcomingBookings,
      activeConversationsNeedingReply,
      savedListings
    };
  }

  res.status(200).json({
    success: true,
    data: overview
  });
});

// @desc    Get public user profile
// @route   GET /api/v1/users/:id
// @access  Public
const getPublicProfile = asyncHandler(async (req, res, next) => {
  const { role } = req.query;

  if (role !== undefined && !['owner', 'borrower'].includes(role)) {
    return next(new ErrorResponse('Invalid role', 400));
  }

  const select = {
    id: true,
    fullName: true,
    avatarPublicId: true,
    avatarUrl: true,
    bio: true,
    ratingAverage: true,
    ratingCount: true,
    responseRate: true,
    responseTime: true,
    statsTotalListings: true,
    statsActiveListings: true,
    statsTotalBookings: true,
    statsCompletedBookings: true,
    statsTotalEarnings: true,
    statsTotalSpent: true,
    statsProfileViews: true,
    ownerRatingAverage: true,
    ownerRatingCount: true,
    ownerTotalListings: true,
    ownerActiveListings: true,
    ownerCompletedBookings: true,
    ownerTotalEarnings: true,
    buyerRatingAverage: true,
    buyerRatingCount: true,
    buyerTotalBookings: true,
    buyerCompletedBookings: true,
    buyerTotalSpent: true,
    createdAt: true,
    emailVerified: true,
    phoneVerified: true,
    identityVerified: true
  };

  let user = await prisma.user.findUnique({ where: { id: req.params.id }, select });

  if (!user) {
    return next(new ErrorResponse('User not found', 404));
  }

  // Increment profile views if viewer is different user
  if (req.user && req.user.id !== req.params.id) {
    user = await prisma.user.update({
      where: { id: req.params.id },
      data: { statsProfileViews: { increment: 1 } },
      select
    });
  }

  const data = {
    fullName: user.fullName,
    avatar: { public_id: user.avatarPublicId, url: user.avatarUrl },
    bio: user.bio,
    rating: { average: user.ratingAverage, count: user.ratingCount },
    responseRate: user.responseRate,
    responseTime: user.responseTime,
    stats: {
      totalListings: user.statsTotalListings,
      activeListings: user.statsActiveListings,
      totalBookings: user.statsTotalBookings,
      completedBookings: user.statsCompletedBookings,
      totalEarnings: user.statsTotalEarnings,
      totalSpent: user.statsTotalSpent,
      profileViews: user.statsProfileViews
    },
    ownerProfile: {
      rating: { average: user.ownerRatingAverage, count: user.ownerRatingCount },
      stats: {
        totalListings: user.ownerTotalListings,
        activeListings: user.ownerActiveListings,
        completedBookings: user.ownerCompletedBookings,
        totalEarnings: user.ownerTotalEarnings
      }
    },
    buyerProfile: {
      rating: { average: user.buyerRatingAverage, count: user.buyerRatingCount },
      stats: {
        totalBookings: user.buyerTotalBookings,
        completedBookings: user.buyerCompletedBookings,
        totalSpent: user.buyerTotalSpent
      }
    },
    createdAt: user.createdAt,
    verification: {
      email: { verified: user.emailVerified },
      phone: { verified: user.phoneVerified },
      identity: { verified: user.identityVerified }
    }
  };

  // ?role=owner|borrower scopes rating/stats to that profile instead of the
  // legacy combined fields — used by pages showing a user's standing in one
  // specific role (e.g. as the owner of the listing being viewed).
  if (role) {
    const profile = role === 'owner' ? data.ownerProfile : data.buyerProfile;
    data.rating = profile.rating;
    data.stats = { ...data.stats, ...profile.stats };
  }

  res.status(200).json({
    success: true,
    data
  });
});

// @desc    Get verification status
// @route   GET /api/v1/users/verification
// @access  Private
const getVerificationStatus = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      emailVerified: true, emailVerifiedAt: true, emailVerificationAttempts: true, emailVerificationLastSent: true,
      phoneVerified: true, phoneVerifiedAt: true, phoneVerificationAttempts: true, phoneVerificationLastSent: true,
      identityVerified: true, identityVerifiedAt: true, identityStatus: true, identityDocumentType: true,
      identityDocumentNumber: true, identityRejectionReason: true,
      biometricVerified: true, biometricVerifiedAt: true, biometricStatus: true, biometricRejectionReason: true
    }
  });

  res.status(200).json({
    success: true,
    data: userService.serializeUser(user).verification
  });
});

// @desc    Upload ID document
// @route   POST /api/v1/users/verification/id
// @access  Private
const uploadIDDocument = asyncHandler(async (req, res, next) => {
  const { documentType } = req.body;

  if (!documentType || !['cnic', 'passport', 'driving_license'].includes(documentType)) {
    return next(new ErrorResponse('Valid document type is required', 400));
  }

  if (!req.files || !req.files.frontImage) {
    return next(new ErrorResponse('Front image is required', 400));
  }

  try {
    const documents = [];

    const frontResult = await uploadToCloudinary(req.files.frontImage[0].buffer, {
      folder: 'id-documents',
      resource_type: 'image'
    });
    documents.push({ side: 'front', publicId: frontResult.public_id, url: frontResult.secure_url });

    if (req.files.backImage) {
      const backResult = await uploadToCloudinary(req.files.backImage[0].buffer, {
        folder: 'id-documents',
        resource_type: 'image'
      });
      documents.push({ side: 'back', publicId: backResult.public_id, url: backResult.secure_url });
    }

    await prisma.$transaction([
      prisma.userIdentityDocument.deleteMany({ where: { userId: req.user.id } }),
      prisma.userIdentityDocument.createMany({
        data: documents.map((d) => ({ id: crypto.randomUUID(), userId: req.user.id, ...d }))
      }),
      prisma.user.update({
        where: { id: req.user.id },
        data: {
          identityVerified: false,
          identityStatus: 'pending',
          identityDocumentType: documentType,
          identityVerifiedAt: null,
          identityRejectionReason: null
        }
      })
    ]);

    res.status(200).json({
      success: true,
      data: {
        message: 'ID document uploaded successfully. Verification is pending.',
        status: 'pending'
      }
    });
  } catch (error) {
    return next(new ErrorResponse('Document upload failed', 500));
  }
});

// @desc    Upload biometric verification
// @route   POST /api/v1/users/verification/biometric
// @access  Private
const verifyBiometric = asyncHandler(async (req, res, next) => {
  if (!req.files || !req.files.selfieImage) {
    return next(new ErrorResponse('Selfie image is required', 400));
  }

  try {
    const selfieResult = await uploadToCloudinary(req.files.selfieImage[0].buffer, {
      folder: 'biometric-verification',
      resource_type: 'image'
    });

    const data = {
      biometricVerified: false,
      biometricStatus: 'pending',
      biometricSelfiePublicId: selfieResult.public_id,
      biometricSelfieUrl: selfieResult.secure_url,
      biometricLivenessPublicId: null,
      biometricLivenessUrl: null,
      biometricVerifiedAt: null,
      biometricRejectionReason: null
    };

    if (req.files.livenessVideo) {
      const videoResult = await uploadToCloudinary(req.files.livenessVideo[0].buffer, {
        folder: 'biometric-verification',
        resource_type: 'video'
      });
      data.biometricLivenessPublicId = videoResult.public_id;
      data.biometricLivenessUrl = videoResult.secure_url;
    }

    await prisma.user.update({ where: { id: req.user.id }, data });

    res.status(200).json({
      success: true,
      data: {
        message: 'Biometric data uploaded successfully. Verification is pending.',
        status: 'pending'
      }
    });
  } catch (error) {
    return next(new ErrorResponse('Biometric upload failed', 500));
  }
});

// @desc    Get user reviews
// @route   GET /api/v1/users/:id/reviews
// @access  Public
const getReviews = asyncHandler(async (req, res, next) => {
  const { page = 1, limit = 10, sortBy = 'recent', role } = req.query;

  if (role !== undefined && !['owner', 'borrower'].includes(role)) {
    return next(new ErrorResponse('Invalid role', 400));
  }

  let orderBy = [{ createdAt: 'desc' }];
  if (sortBy === 'highest') orderBy = [{ rating: 'desc' }, { createdAt: 'desc' }];
  if (sortBy === 'lowest') orderBy = [{ rating: 'asc' }, { createdAt: 'desc' }];

  // ?role=owner|borrower scopes to reviews received in that role only, so a
  // 'both' user's public profile can show owner reviews and buyer reviews
  // separately instead of one blended list.
  const where = { revieweeId: req.params.id, ...(role && { revieweeRole: role }) };

  const [reviews, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        reviewer: { select: { id: true, fullName: true, avatarUrl: true, avatarPublicId: true } },
        listing: { select: { id: true, title: true } }
      },
      orderBy,
      skip: (page - 1) * limit,
      take: Number(limit)
    }),
    prisma.review.count({ where })
  ]);

  res.status(200).json({
    success: true,
    data: {
      reviews: reviews.map((r) => ({
        ...r,
        reviewerId: { ...r.reviewer, avatar: { public_id: r.reviewer.avatarPublicId, url: r.reviewer.avatarUrl } },
        listingId: r.listing
      })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit)
      }
    }
  });
});

// @desc    Add user review
// @route   POST /api/v1/users/:id/reviews
// @access  Private
const addReview = asyncHandler(async (req, res, next) => {
  const { rating, comment, bookingId } = req.body;

  // Validate input
  const validation = validateInput({
    rating: { value: rating, rules: ['required', 'number', 'min:1', 'max:5'] },
    comment: { value: comment, rules: ['required', 'string', 'max:1000'] },
    bookingId: { value: bookingId, rules: ['required', 'string'] }
  });

  if (!validation.isValid) {
    return next(new ErrorResponse('Validation failed', 400, validation.errors));
  }

  // Check if booking exists and is completed
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });

  if (!booking) {
    return next(new ErrorResponse('Booking not found', 404));
  }

  if (booking.status !== 'completed') {
    return next(new ErrorResponse('Can only review completed bookings', 400));
  }

  // Check if user was part of this booking
  if (booking.renterId !== req.user.id && booking.ownerId !== req.user.id) {
    return next(new ErrorResponse('Not authorized to review this booking', 403));
  }

  // Check if review already exists
  const existingReview = await prisma.review.findUnique({
    where: { bookingId_reviewerId_revieweeId: { bookingId, reviewerId: req.user.id, revieweeId: req.params.id } }
  });

  if (existingReview) {
    return next(new ErrorResponse('Review already exists for this booking', 400));
  }

  // Create review — revieweeRole records which hat the reviewee was
  // wearing in this booking, so ownerProfile/buyerProfile ratings stay
  // independent. The review create and the user's rolled-up rating update
  // are wrapped in a transaction (the old Mongo version did them as two
  // separate non-atomic saves).
  const revieweeRole = booking.ownerId === req.params.id ? 'owner' : 'borrower';

  const review = await prisma.$transaction(async (tx) => {
    const created = await tx.review.create({
      data: {
        id: crypto.randomUUID(),
        bookingId,
        reviewerId: req.user.id,
        revieweeId: req.params.id,
        revieweeRole,
        listingId: booking.listingId,
        rating,
        comment
      }
    });

    const agg = await tx.review.aggregate({ where: { revieweeId: req.params.id }, _avg: { rating: true }, _count: true });

    await tx.user.update({
      where: { id: req.params.id },
      data: { ratingAverage: agg._avg.rating || 0, ratingCount: agg._count }
    });

    return created;
  });

  const populated = await prisma.review.findUnique({
    where: { id: review.id },
    include: { reviewer: { select: { id: true, fullName: true, avatarUrl: true, avatarPublicId: true } } }
  });

  res.status(201).json({
    success: true,
    data: {
      ...populated,
      reviewerId: { ...populated.reviewer, avatar: { public_id: populated.reviewer.avatarPublicId, url: populated.reviewer.avatarUrl } }
    }
  });
});

// @desc    Toggle blocking a user (marketplace safety control — see
//          docs/redesign/06-messages.md). A blocked user can't message you
//          or start a new conversation with you.
// @route   POST /api/v1/users/:id/block
// @access  Private
const toggleBlock = asyncHandler(async (req, res, next) => {
  if (req.params.id === req.user.id) {
    return next(new ErrorResponse('Cannot block yourself', 400));
  }

  const existing = await prisma.userBlock.findUnique({
    where: { blockerId_blockedId: { blockerId: req.user.id, blockedId: req.params.id } }
  });

  let blocked;
  if (existing) {
    await prisma.userBlock.delete({ where: { blockerId_blockedId: { blockerId: req.user.id, blockedId: req.params.id } } });
    blocked = false;
  } else {
    await prisma.userBlock.create({ data: { blockerId: req.user.id, blockedId: req.params.id } });
    blocked = true;
  }

  res.json({ success: true, data: { blocked } });
});

// @desc    Report a user (e.g. from a conversation) — feeds the admin
//          moderation queue. See docs/redesign/06-messages.md and
//          11-admin-panel.md.
// @route   POST /api/v1/users/:id/report
// @access  Private
const reportUser = asyncHandler(async (req, res, next) => {
  const { reason, description, conversationId } = req.body;

  if (!reason) {
    return next(new ErrorResponse('A reason is required', 400));
  }

  const reportedUser = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!reportedUser) {
    return next(new ErrorResponse('User not found', 404));
  }

  await prisma.userReport.create({
    data: {
      id: crypto.randomUUID(),
      reportedUserId: req.params.id,
      reportedById: req.user.id,
      reason,
      description,
      conversationId: conversationId || undefined
    }
  });

  res.status(201).json({ success: true, message: 'Report submitted. Our team will review it.' });
});

// @desc    Search users for dispute filing
// @route   GET /api/v1/users/search
// @access  Private
const searchUsers = asyncHandler(async (req, res) => {
  const { query } = req.query;

  if (!query || query.trim().length < 2) {
    return res.json({
      success: true,
      data: []
    });
  }

  // Search by name, email, or phone
  const users = await prisma.user.findMany({
    where: {
      id: { not: req.user.id }, // Exclude current user
      status: 'active',
      OR: [
        { fullName: { contains: query, mode: 'insensitive' } },
        { email: { contains: query, mode: 'insensitive' } },
        { phone: { contains: query, mode: 'insensitive' } }
      ]
    },
    select: { id: true, fullName: true, email: true, phone: true, avatarUrl: true, avatarPublicId: true, role: true },
    take: 20
  });

  res.json({
    success: true,
    data: users.map((u) => ({ ...u, avatar: { public_id: u.avatarPublicId, url: u.avatarUrl } }))
  });
});

module.exports = {
  getProfile,
  updateProfile,
  getUserStats,
  getDashboardOverview,
  getPublicProfile,
  getVerificationStatus,
  uploadIDDocument,
  verifyBiometric,
  getReviews,
  addReview,
  searchUsers,
  toggleBlock,
  reportUser
};
