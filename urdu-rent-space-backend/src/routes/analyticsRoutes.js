const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');

// @route   GET /api/v1/analytics/overview
router.get('/overview', protect, asyncHandler(async (req, res) => {
  const userId = req.user.id;

  const [totalListings, activeListings, totalBookings, completedBookings, viewsAgg] = await Promise.all([
    prisma.listing.count({ where: { ownerId: userId } }),
    prisma.listing.count({ where: { ownerId: userId, status: 'active' } }),
    prisma.booking.count({ where: { ownerId: userId } }),
    prisma.booking.count({ where: { ownerId: userId, status: 'completed' } }),
    prisma.listing.aggregate({ where: { ownerId: userId }, _sum: { statsViews: true } })
  ]);

  res.json({
    success: true,
    data: {
      totalListings,
      activeListings,
      totalBookings,
      completedBookings,
      totalViews: Number(viewsAgg._sum.statsViews || 0)
    }
  });
}));

// @route   GET /api/v1/analytics/earnings
router.get('/earnings', protect, asyncHandler(async (req, res) => {
  const { period = '30d' } = req.query;

  let startDate = new Date();
  if (period === '7d') startDate.setDate(startDate.getDate() - 7);
  else if (period === '30d') startDate.setDate(startDate.getDate() - 30);
  else if (period === '90d') startDate.setDate(startDate.getDate() - 90);

  const agg = await prisma.booking.aggregate({
    where: { ownerId: req.user.id, status: 'completed', createdAt: { gte: startDate } },
    _sum: { pricingTotalAmount: true },
    _count: true
  });

  res.json({
    success: true,
    data: {
      period,
      totalEarnings: agg._sum.pricingTotalAmount || 0,
      bookingsCount: agg._count
    }
  });
}));

// @route   GET /api/v1/analytics/listings/:id
router.get('/listings/:id', protect, asyncHandler(async (req, res) => {
  const listing = await prisma.listing.findFirst({ where: { id: req.params.id, ownerId: req.user.id } });

  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  const bookings = await prisma.booking.count({ where: { listingId: req.params.id } });

  res.json({
    success: true,
    data: {
      views: listing.statsViews || 0,
      bookings,
      rating: listing.ratingAverage || 0,
      reviewsCount: listing.ratingCount || 0
    }
  });
}));

module.exports = router;
