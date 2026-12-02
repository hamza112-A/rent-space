const express = require('express');
const router = express.Router();
const slugify = require('slugify');
const { protect, ownerOnly } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const prisma = require('../config/prisma');
const { LISTING_CARD_INCLUDE, serializeListing } = require('../services/listingService');

// Pro and Business tiers both get the storefront/brand page — see
// "Storefront/brand page" in docs/redesign/02-subscription-tiers.md. Checked
// against the live plan id rather than the cached features blob, same
// pattern as the business-plan gate on listing bulk upload.
const STOREFRONT_PLANS = ['pro', 'business'];
const isStorefrontEligible = (user) => STOREFRONT_PLANS.includes(user.subscriptionPlan);

const serializeStorefront = (user) => ({
  enabled: user.storefrontEnabled,
  slug: user.storefrontSlug,
  name: user.storefrontName,
  tagline: user.storefrontTagline,
  description: user.storefrontDescription,
  logoUrl: user.storefrontLogoUrl,
  bannerUrl: user.storefrontBannerUrl
});

// @route   GET /api/v1/storefront/me/settings
// @desc    Get the current owner's storefront config + eligibility
// @access  Private (owner)
router.get('/me/settings', protect, ownerOnly, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  res.json({
    success: true,
    data: { storefront: serializeStorefront(user), eligible: isStorefrontEligible(user) }
  });
}));

// @route   PUT /api/v1/storefront
// @desc    Create or update the current owner's storefront page
// @access  Private (owner, Pro/Business plan)
router.put('/', protect, ownerOnly, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!isStorefrontEligible(user)) {
    return res.status(403).json({
      success: false,
      message: 'Storefront pages are available on Pro and Business plans.',
      upgradeRequired: true
    });
  }

  const { name, tagline, description, logoUrl, bannerUrl, enabled } = req.body;
  let { slug } = req.body;

  if (slug) {
    slug = slugify(slug, { lower: true, strict: true });
    if (!slug) {
      return res.status(400).json({ success: false, message: 'Invalid storefront URL' });
    }
    const existing = await prisma.user.findFirst({ where: { storefrontSlug: slug, id: { not: user.id } } });
    if (existing) {
      return res.status(400).json({ success: false, message: 'That storefront URL is already taken' });
    }
  } else if (!user.storefrontSlug) {
    slug = slugify(`${user.fullName}-${user.id.slice(-6)}`, { lower: true, strict: true });
  }

  const data = {};
  if (slug) data.storefrontSlug = slug;
  if (name !== undefined) data.storefrontName = name;
  if (tagline !== undefined) data.storefrontTagline = tagline;
  if (description !== undefined) data.storefrontDescription = description;
  if (logoUrl !== undefined) data.storefrontLogoUrl = logoUrl;
  if (bannerUrl !== undefined) data.storefrontBannerUrl = bannerUrl;
  if (enabled !== undefined) data.storefrontEnabled = enabled;

  const updated = await prisma.user.update({ where: { id: user.id }, data });
  res.json({ success: true, data: serializeStorefront(updated) });
}));

// @route   GET /api/v1/storefront/:slug
// @desc    Public storefront page — owner branding + their active listings
// @access  Public
router.get('/:slug', asyncHandler(async (req, res) => {
  const owner = await prisma.user.findFirst({
    where: { storefrontSlug: req.params.slug, storefrontEnabled: true },
    select: {
      fullName: true, avatarUrl: true, avatarPublicId: true,
      ratingAverage: true, ratingCount: true, createdAt: true,
      storefrontSlug: true, storefrontName: true, storefrontTagline: true,
      storefrontDescription: true, storefrontLogoUrl: true, storefrontBannerUrl: true, storefrontEnabled: true,
      id: true
    }
  });

  if (!owner) {
    return res.status(404).json({ success: false, message: 'Storefront not found' });
  }

  const listings = await prisma.listing.findMany({
    where: { ownerId: owner.id, status: 'active' },
    orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
    include: LISTING_CARD_INCLUDE
  });

  res.json({
    success: true,
    data: {
      storefront: serializeStorefront(owner),
      owner: {
        fullName: owner.fullName,
        avatar: { public_id: owner.avatarPublicId, url: owner.avatarUrl },
        rating: { average: owner.ratingAverage, count: owner.ratingCount },
        memberSince: owner.createdAt
      },
      listings: listings.map(serializeListing)
    }
  });
}));

module.exports = router;
