const express = require('express');
const router = express.Router();
const multer = require('multer');
const crypto = require('crypto');
const { ListingCategory, City } = require('@prisma/client');
const { protect, optionalAuth, ownerOnly } = require('../middleware/auth');
const prisma = require('../config/prisma');
const userService = require('../services/userService');
const {
  LISTING_DETAIL_INCLUDE, LISTING_CARD_INCLUDE, serializeListing,
  derivePricingTiers, generateSlug, buildListingData
} = require('../services/listingService');
const asyncHandler = require('../middleware/asyncHandler');
const { upload } = require('../middleware/upload');
const { uploadToCloudinary } = require('../services/uploadService');
const { getSafetyGuidelinesForCategory, getDefaultDisclaimers } = require('../utils/safetyGuidelines');
const { parseCsv } = require('../utils/csv');
const { FEATURED_BOOST } = require('../config/subscriptionPlans');
const config = require('../config/env');
const stripe = require('stripe')(config.STRIPE_SECRET_KEY);

// Business-tier team members act on the organization owner's listing pool
// instead of their own — see models/Organization.js and "Multi-user team
// accounts" in docs/redesign/02-subscription-tiers.md. A staff/admin member
// creating a listing has it owned by the billing owner (so it counts
// against/benefits from the owner's plan) with `createdBy` recording who
// actually made it.
const resolveEffectiveOwner = async (actingUser) => {
  if (!actingUser.organizationId) {
    return { ownerId: actingUser.id, createdBy: undefined, billingUser: actingUser };
  }
  const org = await prisma.organization.findUnique({ where: { id: actingUser.organizationId } });
  if (!org || org.ownerId === actingUser.id) {
    return { ownerId: actingUser.id, createdBy: undefined, billingUser: actingUser };
  }
  const billingUser = await prisma.user.findUnique({ where: { id: org.ownerId } });
  return { ownerId: org.ownerId, createdBy: actingUser.id, billingUser };
};

const canManageListing = async (user, listing) => {
  if (listing.ownerId === user.id) return true;
  if (user.isAdmin || user.isSuperAdmin) return true;
  if (user.organizationId) {
    const org = await prisma.organization.findUnique({ where: { id: user.organizationId } });
    if (org && org.ownerId === listing.ownerId) return true;
  }
  return false;
};

const ownerSummary = (owner) => owner && {
  id: owner.id,
  fullName: owner.fullName,
  profileImage: owner.avatarUrl,
  phone: owner.phone,
  role: owner.role,
  createdAt: owner.createdAt,
  verificationLevel: userService.verificationLevel(owner),
  isEmailVerified: owner.emailVerified,
  isPhoneVerified: owner.phoneVerified
};

// CSV bulk listing upload (Business tier only) — separate multer instance
// since the shared `upload` middleware's fileFilter only allows image/video
// mimetypes.
const bulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const isCsv = file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.originalname.toLowerCase().endsWith('.csv');
    cb(isCsv ? null : new Error('Only CSV files are supported'), isCsv);
  }
});

const BULK_UPLOAD_COLUMNS = [
  'title', 'titleUrdu', 'description', 'descriptionUrdu', 'category', 'subcategory',
  'city', 'area', 'address', 'pricingDaily', 'pricingHourly', 'pricingWeekly',
  'pricingMonthly', 'features', 'imageUrls'
];
const BULK_UPLOAD_REQUIRED_COLUMNS = ['title', 'description', 'category', 'subcategory', 'city', 'address'];

// Extends a listing's featured placement by FEATURED_BOOST.days from whichever
// is later: now, or its current featuredUntil (so stacking a boost on an
// already-boosted listing extends it rather than wasting the overlap).
const applyFeaturedBoost = async (listing) => {
  const now = new Date();
  const base = listing.featuredUntil && listing.featuredUntil > now ? listing.featuredUntil : now;
  const featuredUntil = new Date(base);
  featuredUntil.setDate(featuredUntil.getDate() + FEATURED_BOOST.days);

  return prisma.listing.update({
    where: { id: listing.id },
    data: { featured: true, featuredUntil },
    include: LISTING_DETAIL_INCLUDE
  });
};

const uploadListingImages = async (files, startOrder = 0) => Promise.all(files.map(async (file, index) => {
  try {
    if (config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY) {
      const result = await uploadToCloudinary(file.buffer, { folder: 'listings', width: 1200, height: 800 });
      return { publicId: result.public_id, url: result.secure_url, order: startOrder + index };
    }
    // Fallback: base64 data URL (dev without Cloudinary configured)
    const base64 = file.buffer.toString('base64');
    return { publicId: `local_${Date.now()}_${index}`, url: `data:${file.mimetype};base64,${base64}`, order: startOrder + index };
  } catch (error) {
    console.error('Image upload error:', error);
    const base64 = file.buffer.toString('base64');
    return { publicId: `local_${Date.now()}_${index}`, url: `data:${file.mimetype};base64,${base64}`, order: startOrder + index };
  }
}));

// @route   POST /api/v1/listings/:id/favorite
// @desc    Toggle the current user's favorite/saved status for a listing
// @access  Private
router.post('/:id/favorite', protect, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  const key = { userId_listingId: { userId: req.user.id, listingId: listing.id } };
  const existing = await prisma.userFavorite.findUnique({ where: key });
  let favorited;

  if (!existing) {
    await prisma.$transaction([
      prisma.userFavorite.create({ data: { userId: req.user.id, listingId: listing.id } }),
      prisma.listing.update({ where: { id: listing.id }, data: { statsFavorites: { increment: 1 } } })
    ]);
    favorited = true;
  } else {
    await prisma.$transaction([
      prisma.userFavorite.delete({ where: key }),
      prisma.listing.update({ where: { id: listing.id }, data: { statsFavorites: { decrement: 1 } } })
    ]);
    favorited = false;
  }

  res.json({ success: true, data: { favorited } });
}));

// @route   GET /api/v1/listings/favorites (MUST be before /:id)
// @desc    Get the current user's saved/favorited listings
// @access  Private
router.get('/favorites', protect, asyncHandler(async (req, res) => {
  const favorites = await prisma.userFavorite.findMany({
    where: { userId: req.user.id },
    include: { listing: { include: LISTING_CARD_INCLUDE } }
  });
  res.json({ success: true, data: favorites.map((f) => serializeListing(f.listing)) });
}));

// @route   PUT /api/v1/listings/:id/renew (MUST be before /:id)
// @desc    Extend an expiring/expired listing's expiresAt by the owner's
//          current plan listing duration — the one-click renew from
//          docs/redesign/04-my-listings.md's expiry warning.
// @access  Private (owner of the listing)
router.put('/:id/renew', protect, ownerOnly, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }
  if (!(await canManageListing(req.user, listing))) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  const owner = await prisma.user.findUnique({ where: { id: listing.ownerId } });
  const listingDuration = owner.subscriptionListingDurationHrs ?? 720;

  const data = {};
  if (listingDuration !== -1) {
    const base = listing.expiresAt && listing.expiresAt > new Date() ? listing.expiresAt : new Date();
    const newExpiry = new Date(base);
    newExpiry.setHours(newExpiry.getHours() + listingDuration);
    data.expiresAt = newExpiry;
  } else {
    data.expiresAt = null;
  }

  if (listing.status === 'expired') {
    data.status = 'active';
  }

  const updated = await prisma.listing.update({ where: { id: listing.id }, data, include: LISTING_DETAIL_INCLUDE });
  res.json({ success: true, data: serializeListing(updated) });
}));

// @route   GET /api/v1/listings/safety-guidelines/:category
// @desc    Get category-specific safety guidelines templates
// @access  Public
router.get('/safety-guidelines/:category', asyncHandler(async (req, res) => {
  const { category } = req.params;

  const guidelines = getSafetyGuidelinesForCategory(category);
  const disclaimers = getDefaultDisclaimers(category);

  res.json({
    success: true,
    data: { safetyGuidelines: { categorySpecific: guidelines }, disclaimers }
  });
}));

// @route   GET /api/v1/listings/user/my-listings (MUST be before /:id)
// Only owners can have listings
router.get('/user/my-listings', protect, ownerOnly, asyncHandler(async (req, res) => {
  const actingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
  const { ownerId } = await resolveEffectiveOwner(actingUser);
  const listings = await prisma.listing.findMany({
    where: { ownerId },
    orderBy: { createdAt: 'desc' },
    include: LISTING_CARD_INCLUDE
  });
  res.json({ success: true, data: listings.map(serializeListing) });
}));

// @route   GET /api/v1/listings
router.get('/', optionalAuth, asyncHandler(async (req, res) => {
  const { category, subcategory, city, location, minPrice, maxPrice, verified, instantBook, minRating, search, query, sort, page = 1, limit = 10 } = req.query;

  // Lazily clear expired boosts so `featured` stays accurate without a cron
  // job — same lazy-sync pattern used for subscription plan details.
  await prisma.listing.updateMany({
    where: { featured: true, featuredUntil: { lt: new Date() } },
    data: { featured: false }
  });

  const where = { status: 'active' };
  const andConditions = [];

  if (category) where.category = category;
  if (subcategory) where.subcategory = subcategory;
  if (verified === 'true') where.verified = true;
  if (instantBook === 'true') where.availabilityInstantBook = true;
  if (minRating) where.ratingAverage = { gte: Number(minRating) };

  // `location.city` used to be a free-text substring match against a Mongo
  // string enum; Postgres enums only support equality, so an exact (case-
  // insensitive) city match is combined with a substring match against the
  // free-text area field instead.
  const cityOrLocation = city || location;
  if (cityOrLocation) {
    const term = String(cityOrLocation).trim();
    const orGroup = [{ locationArea: { contains: term, mode: 'insensitive' } }];
    const matchedCity = Object.values(City).find((c) => c.toLowerCase() === term.toLowerCase());
    if (matchedCity) orGroup.push({ locationCity: matchedCity });
    andConditions.push({ OR: orGroup });
  }

  if (minPrice || maxPrice) {
    where.pricingDaily = {};
    if (minPrice) where.pricingDaily.gte = Number(minPrice);
    if (maxPrice) where.pricingDaily.lte = Number(maxPrice);
  }

  const searchTerm = search || query;
  if (searchTerm) {
    andConditions.push({
      OR: [
        { title: { contains: searchTerm, mode: 'insensitive' } },
        { titleUrdu: { contains: searchTerm, mode: 'insensitive' } },
        { description: { contains: searchTerm, mode: 'insensitive' } }
      ]
    });
  }

  if (andConditions.length) where.AND = andConditions;

  // Featured listings (active boosts, from tier credits or a la carte
  // purchase — see docs/redesign/01-business-model.md) always rank first,
  // then the requested sort breaks ties within each group.
  const sortOptions = {
    newest: [{ featured: 'desc' }, { createdAt: 'desc' }],
    price_low: [{ featured: 'desc' }, { pricingDaily: 'asc' }],
    price_high: [{ featured: 'desc' }, { pricingDaily: 'desc' }],
    rating: [{ featured: 'desc' }, { ratingAverage: 'desc' }]
  };

  const [listings, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      orderBy: sortOptions[sort] || sortOptions.newest,
      skip: (page - 1) * limit,
      take: Number(limit),
      include: {
        images: { orderBy: { order: 'asc' } },
        owner: { select: { id: true, fullName: true, avatarUrl: true, emailVerified: true, phoneVerified: true, identityVerified: true, biometricVerified: true } }
      }
    }),
    prisma.listing.count({ where })
  ]);

  res.json({
    success: true,
    data: listings.map((l) => ({
      ...serializeListing(l),
      owner: l.owner && { id: l.owner.id, fullName: l.owner.fullName, profileImage: l.owner.avatarUrl, verificationLevel: userService.verificationLevel(l.owner) }
    })),
    pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / limit) }
  });
}));

// @route   GET /api/v1/listings/:id
router.get('/:id', optionalAuth, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({
    where: { id: req.params.id },
    include: {
      ...LISTING_DETAIL_INCLUDE,
      owner: {
        select: {
          id: true, fullName: true, avatarUrl: true, phone: true, createdAt: true, role: true,
          emailVerified: true, phoneVerified: true, identityVerified: true, biometricVerified: true
        }
      }
    }
  });

  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  const updated = await prisma.listing.update({
    where: { id: listing.id },
    data: { statsViews: { increment: 1 } },
    include: {
      ...LISTING_DETAIL_INCLUDE,
      owner: {
        select: {
          id: true, fullName: true, avatarUrl: true, phone: true, createdAt: true, role: true,
          emailVerified: true, phoneVerified: true, identityVerified: true, biometricVerified: true
        }
      }
    }
  });

  res.json({ success: true, data: { ...serializeListing(updated), owner: ownerSummary(updated.owner) } });
}));

// @route   POST /api/v1/listings
// Only owners can create listings
router.post('/', protect, ownerOnly, upload.array('images', 10), asyncHandler(async (req, res) => {
  // Get user's subscription info — Business-tier team members share the
  // organization owner's plan and listing pool (see resolveEffectiveOwner).
  const actingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
  const { ownerId, createdBy, billingUser } = await resolveEffectiveOwner(actingUser);

  // Check listing limits
  const activeListings = await prisma.listing.count({
    where: { ownerId, status: { in: ['active', 'pending'] } }
  });

  const maxListings = billingUser.subscriptionMaxListings || 5;
  if (maxListings !== -1 && activeListings >= maxListings) {
    return res.status(403).json({
      success: false,
      message: `You have reached your listing limit (${maxListings}). Please upgrade your plan to create more listings.`,
      upgradeRequired: true
    });
  }

  // Parse JSON fields that were stringified in FormData
  const jsonFields = ['location', 'pricing', 'availability', 'policies', 'specifications'];
  jsonFields.forEach((field) => {
    if (req.body[field] && typeof req.body[field] === 'string') {
      try { req.body[field] = JSON.parse(req.body[field]); } catch (e) { /* keep as string */ }
    }
  });

  const data = buildListingData(req.body);
  data.ownerId = ownerId;
  if (createdBy) data.createdById = createdBy;
  data.ownerPlan = billingUser.subscriptionPlan || 'free';
  data.status = 'active';

  const listingDuration = billingUser.subscriptionListingDurationHrs || 48;
  if (listingDuration !== -1) {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + listingDuration);
    data.expiresAt = expiresAt;
  } else {
    data.expiresAt = null;
  }

  let images = [];
  if (req.files?.length) {
    images = await uploadListingImages(req.files);
  } else if (req.body.imageUrls) {
    try {
      const imageUrls = typeof req.body.imageUrls === 'string' ? JSON.parse(req.body.imageUrls) : req.body.imageUrls;
      if (Array.isArray(imageUrls) && imageUrls.length) {
        images = imageUrls.map((url, index) => ({ publicId: `mock_${Date.now()}_${index}`, url, order: index }));
      }
    } catch (e) { /* ignore parsing errors */ }
  }

  const id = crypto.randomUUID();
  const listing = await prisma.listing.create({
    data: {
      id,
      ...data,
      slug: generateSlug(data.title, id),
      images: images.length ? { create: images } : undefined
    },
    include: LISTING_DETAIL_INCLUDE
  });

  res.status(201).json({ success: true, data: serializeListing(listing) });
}));

// @route   PUT /api/v1/listings/:id
router.put('/:id', protect, upload.array('images', 10), asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id }, include: { images: true } });

  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  if (!(await canManageListing(req.user, listing))) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  // Parse JSON strings from FormData
  const body = {};
  for (const key in req.body) {
    try {
      if (typeof req.body[key] === 'string' && (req.body[key].startsWith('{') || req.body[key].startsWith('['))) {
        body[key] = JSON.parse(req.body[key]);
      } else {
        body[key] = req.body[key];
      }
    } catch (e) {
      body[key] = req.body[key];
    }
  }

  const data = buildListingData(body);
  if (data.title) data.slug = generateSlug(data.title, listing.id);
  data.lastModified = new Date();
  if (body.status === 'active' && !listing.publishedAt) data.publishedAt = new Date();

  if (req.files?.length) {
    const newImages = await uploadListingImages(req.files, listing.images.length);
    data.images = { create: newImages };
  }

  const updated = await prisma.listing.update({ where: { id: listing.id }, data, include: LISTING_DETAIL_INCLUDE });
  res.json({ success: true, data: serializeListing(updated) });
}));

// @route   DELETE /api/v1/listings/:id
router.delete('/:id', protect, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });

  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  if (!(await canManageListing(req.user, listing))) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  await prisma.listing.delete({ where: { id: listing.id } });
  res.json({ success: true, message: 'Listing deleted' });
}));

// @route   POST /api/v1/listings/:id/feature/use-credit
// @desc    Boost a listing using one of the owner's monthly featured-listing
//          credits (Plus/Pro/Business tiers) — free, no payment involved.
// @access  Private (owner of the listing)
router.post('/:id/feature/use-credit', protect, ownerOnly, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  // Credits reset monthly on the subscription's billing cycle; check lazily
  // on use, same pattern as the plan-detail sync in subscriptionRoutes.js.
  let total = user.featuredCreditsTotal || 0;
  let used = user.featuredCreditsUsed || 0;
  let resetAt = user.featuredCreditsResetAt;
  if (resetAt && resetAt < new Date()) {
    used = 0;
    resetAt = new Date();
    resetAt.setMonth(resetAt.getMonth() + 1);
  }

  if (used >= total) {
    return res.status(400).json({
      success: false,
      message: total === 0
        ? 'Your plan has no featured-listing credits. Upgrade your plan or purchase a boost.'
        : 'No featured-listing credits remaining this month. Purchase a boost instead.',
      creditsRemaining: 0
    });
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { featuredCreditsUsed: used + 1, featuredCreditsResetAt: resetAt }
  });
  const updatedListing = await applyFeaturedBoost(listing);

  res.json({
    success: true,
    message: `Listing featured for ${FEATURED_BOOST.days} days`,
    data: { listing: serializeListing(updatedListing), creditsRemaining: total - (used + 1) }
  });
}));

// @route   POST /api/v1/listings/:id/feature/create-payment
// @desc    Create a Stripe Payment Intent to buy a one-off featured boost
//          (for owners without credits, or who don't want to subscribe).
// @access  Private (owner of the listing)
router.post('/:id/feature/create-payment', protect, ownerOnly, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  const paymentIntent = await stripe.paymentIntents.create({
    amount: FEATURED_BOOST.price * 100,
    currency: FEATURED_BOOST.currency.toLowerCase(),
    metadata: { userId: req.user.id, listingId: listing.id, type: 'featured_boost' },
    description: `Featured boost (${FEATURED_BOOST.days} days) for "${listing.title}"`
  });

  const payment = await prisma.payment.create({
    data: {
      payerId: req.user.id,
      listingId: listing.id,
      method: 'stripe',
      status: 'pending',
      amountSubtotal: FEATURED_BOOST.price,
      amountTotal: FEATURED_BOOST.price,
      amountCurrency: FEATURED_BOOST.currency,
      stripePaymentIntentId: paymentIntent.id,
      description: `Featured boost (${FEATURED_BOOST.days} days)`
    }
  });

  res.json({
    success: true,
    data: {
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      amount: FEATURED_BOOST.price,
      days: FEATURED_BOOST.days
    }
  });
}));

// @route   POST /api/v1/listings/:id/feature/confirm
// @desc    Confirm a featured-boost payment and activate the boost.
// @access  Private (owner of the listing)
router.post('/:id/feature/confirm', protect, ownerOnly, asyncHandler(async (req, res) => {
  const { paymentIntentId } = req.body;
  if (!paymentIntentId) {
    return res.status(400).json({ success: false, message: 'Payment Intent ID is required' });
  }

  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  const payment = await prisma.payment.findFirst({
    where: { stripePaymentIntentId: paymentIntentId, payerId: req.user.id, listingId: listing.id }
  });
  if (!payment) {
    return res.status(404).json({ success: false, message: 'Payment record not found' });
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (paymentIntent.status !== 'succeeded') {
    return res.status(400).json({ success: false, message: `Payment status: ${paymentIntent.status}` });
  }

  if (payment.status !== 'completed') {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'completed', completedAt: new Date(), transactionId: paymentIntent.id }
    });
  }

  const updatedListing = await applyFeaturedBoost(listing);

  res.json({
    success: true,
    message: `Listing featured for ${FEATURED_BOOST.days} days`,
    data: { listing: serializeListing(updatedListing) }
  });
}));

// @route   GET /api/v1/listings/bulk-upload/template
// @desc    Download a CSV template for the Business-tier bulk listing upload
// @access  Private (owner)
router.get('/bulk-upload/template', protect, ownerOnly, asyncHandler(async (req, res) => {
  const example = [
    'Toyota Corolla 2020', 'ٹویوٹا کرولا 2020',
    'Well-maintained sedan, available for daily rental.', '',
    'vehicles', 'sedan', 'karachi', 'DHA Phase 5', 'Plot 123, DHA Phase 5',
    '5000', '', '30000', '', 'AC;Bluetooth;Automatic',
    'https://example.com/car1.jpg;https://example.com/car2.jpg'
  ];
  const escapeCell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = `${BULK_UPLOAD_COLUMNS.join(',')}\n${example.map(escapeCell).join(',')}\n`;

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="listing-bulk-upload-template.csv"');
  res.send(csv);
}));

// @route   POST /api/v1/listings/bulk-upload
// @desc    Bulk-create listings from a CSV file — Business plan only, see
//          "Bulk listing upload" in docs/redesign/02-subscription-tiers.md.
// @access  Private (owner, business plan)
router.post('/bulk-upload', protect, ownerOnly, bulkUpload.single('file'), asyncHandler(async (req, res) => {
  const actingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
  const { ownerId, createdBy, billingUser } = await resolveEffectiveOwner(actingUser);
  if (billingUser.subscriptionPlan !== 'business') {
    return res.status(403).json({
      success: false,
      message: 'Bulk listing upload is available on the Business plan only.',
      upgradeRequired: true
    });
  }

  if (!req.file) {
    return res.status(400).json({ success: false, message: 'CSV file is required' });
  }

  const rows = parseCsv(req.file.buffer.toString('utf-8'));
  if (rows.length < 2) {
    return res.status(400).json({ success: false, message: 'CSV file has no data rows' });
  }

  const [headerRow, ...dataRows] = rows;
  const header = headerRow.map((h) => h.trim());
  const missingColumns = BULK_UPLOAD_REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missingColumns.length) {
    return res.status(400).json({
      success: false,
      message: `CSV is missing required columns: ${missingColumns.join(', ')}`
    });
  }

  const validCategories = Object.values(ListingCategory);
  const results = { created: 0, errors: [] };

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2; // +1 for the header row, +1 for 1-indexing
    if (row.every((cell) => !cell?.trim())) continue;

    const record = {};
    header.forEach((col, idx) => { record[col] = (row[idx] || '').trim(); });

    const rowErrors = [];
    BULK_UPLOAD_REQUIRED_COLUMNS.forEach((col) => {
      if (!record[col]) rowErrors.push(`${col} is required`);
    });
    if (record.category && !validCategories.includes(record.category)) {
      rowErrors.push(`category "${record.category}" is invalid (must be one of: ${validCategories.join(', ')})`);
    }

    const pricing = {
      hourly: parseFloat(record.pricingHourly),
      daily: parseFloat(record.pricingDaily),
      weekly: parseFloat(record.pricingWeekly),
      monthly: parseFloat(record.pricingMonthly)
    };
    if (!Object.values(pricing).some((v) => !isNaN(v) && v > 0)) {
      rowErrors.push('at least one of pricingHourly/pricingDaily/pricingWeekly/pricingMonthly is required');
    }
    Object.keys(pricing).forEach((key) => {
      if (isNaN(pricing[key]) || pricing[key] <= 0) delete pricing[key];
    });

    if (rowErrors.length) {
      results.errors.push({ row: rowNumber, title: record.title || '(untitled)', errors: rowErrors });
      continue;
    }

    const features = (record.features || '').split(';').map((f) => f.trim()).filter(Boolean);
    const imageUrls = (record.imageUrls || '').split(';').map((u) => u.trim()).filter(Boolean);

    try {
      const data = buildListingData({
        title: record.title,
        titleUrdu: record.titleUrdu || undefined,
        description: record.description,
        descriptionUrdu: record.descriptionUrdu || undefined,
        category: record.category,
        subcategory: record.subcategory,
        location: { address: record.address, area: record.area || undefined, city: record.city },
        pricing: Object.keys(pricing).length ? derivePricingTiers(pricing) : pricing,
        features,
        safetyGuidelines: { categorySpecific: getSafetyGuidelinesForCategory(record.category) },
        disclaimers: getDefaultDisclaimers(record.category)
      });

      const id = crypto.randomUUID();
      await prisma.listing.create({
        data: {
          id,
          ...data,
          ownerId,
          createdById: createdBy,
          ownerPlan: 'business',
          status: 'active',
          expiresAt: null, // Business plan listings never expire
          slug: generateSlug(record.title, id),
          images: imageUrls.length
            ? { create: imageUrls.map((url, idx) => ({ publicId: `bulk_${Date.now()}_${i}_${idx}`, url, order: idx })) }
            : undefined,
          categorySpecificSafety: {
            create: getSafetyGuidelinesForCategory(record.category).map(({ title, description, icon, mandatory }) => ({ title, description, icon, mandatory }))
          }
        }
      });
      results.created++;
    } catch (err) {
      results.errors.push({ row: rowNumber, title: record.title, errors: [err.message] });
    }
  }

  res.json({ success: true, data: results });
}));

// @route   GET /api/v1/listings/:id/reviews
// @desc    Get reviews for a listing
// @access  Public
router.get('/:id/reviews', optionalAuth, asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, sort = 'newest' } = req.query;

  const listing = await prisma.listing.findUnique({ where: { id: req.params.id } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  const sortOptions = {
    newest: { createdAt: 'desc' },
    oldest: { createdAt: 'asc' },
    highest: { rating: 'desc' },
    lowest: { rating: 'asc' },
    helpful: { helpfulVotesCount: 'desc' }
  };

  const where = { listingId: req.params.id, status: 'active' };

  const [reviews, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: { reviewer: { select: { id: true, fullName: true, avatarUrl: true } } },
      orderBy: sortOptions[sort] || sortOptions.newest,
      skip: (page - 1) * limit,
      take: Number(limit)
    }),
    prisma.review.count({ where })
  ]);

  res.json({
    success: true,
    data: reviews.map((r) => ({ ...r, reviewerId: { ...r.reviewer, profileImage: r.reviewer.avatarUrl } })),
    pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / limit) }
  });
}));

module.exports = router;
