const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { protect, borrowerOnly } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const prisma = require('../config/prisma');
const { getCommissionRate } = require('../config/subscriptionPlans');
const {
  generateBookingId,
  defaultCheckTimes,
  BOOKING_LIST_INCLUDE,
  BOOKING_DETAIL_INCLUDE,
  serializeBooking,
  refundEligible
} = require('../services/bookingService');

// @route   GET /api/v1/bookings
router.get('/', protect, asyncHandler(async (req, res) => {
  const { status, type } = req.query;
  const where = {};

  // Filter based on user role and type parameter
  if (type === 'renter') {
    where.renterId = req.user.id;
  } else if (type === 'owner') {
    where.ownerId = req.user.id;
  } else {
    // Show all bookings related to user based on their role
    if (req.user.role === 'borrower') {
      where.renterId = req.user.id;
    } else if (req.user.role === 'owner') {
      where.ownerId = req.user.id;
    } else {
      // 'both' role can see all their bookings
      where.OR = [{ renterId: req.user.id }, { ownerId: req.user.id }];
    }
  }

  if (status) where.status = status;

  const bookings = await prisma.booking.findMany({
    where,
    include: BOOKING_LIST_INCLUDE,
    orderBy: { createdAt: 'desc' }
  });

  res.json({ success: true, data: bookings.map(serializeBooking) });
}));

// @route   GET /api/v1/bookings/:id
router.get('/:id', protect, asyncHandler(async (req, res) => {
  const booking = await prisma.booking.findUnique({
    where: { id: req.params.id },
    include: BOOKING_DETAIL_INCLUDE
  });

  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (booking.renterId !== req.user.id && booking.ownerId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  res.json({ success: true, data: serializeBooking(booking) });
}));

// @route   POST /api/v1/bookings
// Only borrowers can create bookings (rent items)
router.post('/', protect, borrowerOnly, asyncHandler(async (req, res) => {
  const { listingId, startDate, endDate, message, disclaimerAccepted } = req.body;

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing) {
    return res.status(404).json({ success: false, message: 'Listing not found' });
  }

  if (listing.ownerId === req.user.id) {
    return res.status(400).json({ success: false, message: 'Cannot book your own listing' });
  }

  // Calculate duration and pricing
  const start = new Date(startDate);
  const end = new Date(endDate);
  const days = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) || 1;

  // Check for blocked dates
  if (listing.availabilityBlockedDates && listing.availabilityBlockedDates.length > 0) {
    const blockedDates = listing.availabilityBlockedDates.map((d) => new Date(d).toDateString());

    // Generate all dates in the booking range
    const bookingDates = [];
    const currentDate = new Date(start);
    while (currentDate <= end) {
      bookingDates.push(new Date(currentDate).toDateString());
      currentDate.setDate(currentDate.getDate() + 1);
    }

    // Check if any booking date is blocked
    const conflictingDates = bookingDates.filter((date) => blockedDates.includes(date));
    if (conflictingDates.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Some of the selected dates are not available for booking',
        blockedDates: conflictingDates
      });
    }
  }

  // Check for existing approved/pending bookings that conflict
  const existingBookings = await prisma.booking.findMany({
    where: {
      listingId,
      status: { in: ['approved', 'pending', 'in_progress'] },
      startDate: { lte: end },
      endDate: { gte: start }
    }
  });

  if (existingBookings.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'This listing is already booked for some of the selected dates'
    });
  }

  // Get the best available daily rate
  let dailyRate = listing.pricingDaily != null ? Number(listing.pricingDaily) : 0;
  let priceType = 'daily';

  // If no daily rate, calculate from weekly or monthly
  if (dailyRate === 0 && listing.pricingWeekly != null) {
    dailyRate = Math.round(Number(listing.pricingWeekly) / 7);
    priceType = 'weekly';
  } else if (dailyRate === 0 && listing.pricingMonthly != null) {
    dailyRate = Math.round(Number(listing.pricingMonthly) / 30);
    priceType = 'monthly';
  } else if (dailyRate === 0 && listing.pricingHourly != null) {
    dailyRate = Number(listing.pricingHourly) * 24;
    priceType = 'hourly';
  }

  const subtotal = dailyRate * days;
  const serviceFee = Math.round(subtotal * 0.05); // 5% borrower-side service fee, flat regardless of owner's tier
  const totalAmount = subtotal + serviceFee;

  // Owner-side commission, tiered by the owner's subscription plan at the
  // time of booking (see docs/redesign/01-business-model.md). Deducted from
  // the owner's payout, not added to what the borrower pays.
  const owner = await prisma.user.findUnique({
    where: { id: listing.ownerId },
    select: { subscriptionPlan: true, subscriptionCommissionRate: true }
  });
  const commissionRate = owner?.subscriptionCommissionRate != null
    ? Number(owner.subscriptionCommissionRate)
    : getCommissionRate(owner?.subscriptionPlan);
  const commission = Math.round(subtotal * commissionRate);

  const { checkInScheduledAt, checkOutScheduledAt } = defaultCheckTimes(start, end);

  const data = {
    id: crypto.randomUUID(),
    bookingId: generateBookingId(),
    listingId,
    renterId: req.user.id,
    ownerId: listing.ownerId,
    startDate: start,
    endDate: end,
    durationValue: days,
    durationUnit: 'days',
    pricingPriceType: priceType,
    pricingUnitPrice: dailyRate,
    pricingSubtotal: subtotal,
    pricingServiceFee: serviceFee,
    pricingCommissionRate: commissionRate,
    pricingCommission: commission,
    pricingDeposit: listing.policyDepositAmount != null ? Number(listing.policyDepositAmount) : 0,
    pricingTotalAmount: totalAmount,
    pricingCurrency: listing.pricingCurrency || 'PKR',
    message,
    status: 'pending',
    checkInScheduledAt,
    checkOutScheduledAt
  };

  if (disclaimerAccepted) {
    data.termsAccepted = true;
    data.termsAcceptedAt = new Date();
    data.termsAcceptedIp = req.ip || req.connection.remoteAddress;
    data.termsAcceptedUserAgent = req.headers['user-agent'];
    data.termsDisclaimersVersion = listing.disclaimerTermsLastUpdated
      ? listing.disclaimerTermsLastUpdated.toISOString()
      : new Date().toISOString();
  }

  const booking = await prisma.booking.create({ data, include: BOOKING_LIST_INCLUDE });

  res.status(201).json({ success: true, data: serializeBooking(booking) });
}));

// @route   PUT /api/v1/bookings/:id/status
const BOOKING_STATUSES = ['pending', 'approved', 'rejected', 'cancelled', 'in_progress', 'completed'];

router.put('/:id/status', protect, asyncHandler(async (req, res) => {
  const { status, reason } = req.body;
  const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });

  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (!BOOKING_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, message: 'Invalid status' });
  }

  const isRenter = booking.renterId === req.user.id;
  const isOwner = booking.ownerId === req.user.id;

  // Must be a party to this booking (or an admin) to change its status at all
  if (!isRenter && !isOwner && !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Not authorized to update this booking' });
  }

  // Only owner can approve/reject
  if (['approved', 'rejected'].includes(status)) {
    if (!isOwner && !req.user.isAdmin) {
      return res.status(403).json({ success: false, message: 'Only the listing owner can approve/reject bookings' });
    }
    // Verify user has owner role
    if (!['owner', 'both'].includes(req.user.role) && !req.user.isAdmin) {
      return res.status(403).json({ success: false, message: 'Only owners can approve/reject bookings' });
    }
  }

  // Only renter can cancel
  if (status === 'cancelled' && !isRenter && !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Only the renter can cancel this booking' });
  }

  const data = { status };

  if (status === 'rejected') {
    data.rejectedAt = new Date();
    data.ownerResponseMessage = reason || '';
    data.ownerResponseAt = new Date();
  }

  if (status === 'cancelled') {
    data.cancelledBy = isRenter ? 'renter' : isOwner ? 'owner' : 'admin';
    data.cancelledAt = new Date();
    data.cancellationReason = reason || '';

    const refundInfo = refundEligible({ status, paymentStatus: booking.paymentStatus, startDate: booking.startDate });
    if (refundInfo.eligible) {
      data.refundAmount = Math.round(Number(booking.pricingTotalAmount) * refundInfo.percentage / 100);
      data.refundStatus = 'pending';
    }
  }

  if (status === 'approved') {
    data.approvedAt = new Date();
  }

  if (status === 'completed') {
    data.completedAt = new Date();
  }

  const updated = await prisma.booking.update({
    where: { id: req.params.id },
    data,
    include: BOOKING_DETAIL_INCLUDE
  });

  res.json({ success: true, data: serializeBooking(updated) });
}));

// @route   POST /api/v1/bookings/:id/review
// @desc    Submit a review for a completed booking
// @access  Private (Renter or Owner)
router.post('/:id/review', protect, asyncHandler(async (req, res) => {
  const { rating, comment } = req.body;

  const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });

  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  // Check if user is part of this booking
  const isRenter = booking.renterId === req.user.id;
  const isOwner = booking.ownerId === req.user.id;

  if (!isRenter && !isOwner) {
    return res.status(403).json({ success: false, message: 'Not authorized to review this booking' });
  }

  // Check if booking is completed and paid
  if (booking.status !== 'completed') {
    return res.status(400).json({ success: false, message: 'Can only review completed bookings' });
  }

  if (booking.paymentStatus !== 'paid') {
    return res.status(400).json({ success: false, message: 'Can only review bookings with confirmed payment' });
  }

  // Validate rating
  if (!rating || rating < 1 || rating > 5) {
    return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5' });
  }

  if (!comment || comment.trim().length === 0) {
    return res.status(400).json({ success: false, message: 'Comment is required' });
  }

  // Determine who is reviewing whom, and which hat the reviewee was wearing
  // in this booking (so ownerProfile/buyerProfile ratings stay independent)
  const reviewerId = req.user.id;
  const revieweeId = isRenter ? booking.ownerId : booking.renterId;
  const revieweeRole = isRenter ? 'owner' : 'borrower';

  // Check if user has already reviewed this booking
  const existingReview = await prisma.review.findUnique({
    where: { bookingId_reviewerId_revieweeId: { bookingId: booking.id, reviewerId, revieweeId } }
  });

  if (existingReview) {
    return res.status(400).json({ success: false, message: 'You have already reviewed this booking' });
  }

  // Create the review and roll it into the listing's rating atomically —
  // the old Mongo version did these as two separate non-transactional writes.
  const review = await prisma.$transaction(async (tx) => {
    const created = await tx.review.create({
      data: {
        id: crypto.randomUUID(),
        bookingId: booking.id,
        listingId: booking.listingId,
        reviewerId,
        revieweeId,
        revieweeRole,
        rating,
        comment: comment.trim()
      }
    });

    const listingReviews = await tx.review.findMany({
      where: { listingId: booking.listingId, status: 'active' },
      select: { rating: true }
    });

    if (listingReviews.length > 0) {
      const avgRating = listingReviews.reduce((sum, r) => sum + r.rating, 0) / listingReviews.length;
      await tx.listing.update({
        where: { id: booking.listingId },
        data: {
          ratingAverage: Math.round(avgRating * 10) / 10,
          ratingCount: listingReviews.length
        }
      });
    }

    return created;
  });

  res.status(201).json({
    success: true,
    data: review,
    message: 'Review submitted successfully'
  });
}));

module.exports = router;
