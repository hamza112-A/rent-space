const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { protect } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const prisma = require('../config/prisma');
const {
  ownerEarnings,
  PAYMENT_LIST_INCLUDE,
  PAYMENT_DETAIL_INCLUDE,
  serializePayment,
  serializePaymentMethod
} = require('../services/paymentService');

// Initialize Stripe
const config = require('../config/env');
const stripe = require('stripe')(config.STRIPE_SECRET_KEY);

// @route   GET /api/v1/payments
router.get('/', protect, asyncHandler(async (req, res) => {
  const payments = await prisma.payment.findMany({
    where: { OR: [{ payerId: req.user.id }, { payeeId: req.user.id }] },
    include: PAYMENT_LIST_INCLUDE,
    orderBy: { createdAt: 'desc' }
  });

  res.json({ success: true, data: payments.map(serializePayment) });
}));

// @route   GET /api/v1/payments/methods
router.get('/methods', protect, asyncHandler(async (req, res) => {
  const methods = await prisma.userPaymentMethod.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'asc' }
  });
  res.json({ success: true, data: methods.map(serializePaymentMethod) });
}));

// @route   POST /api/v1/payments/methods
// Note: full card/account numbers must never reach this server - actual
// charges go through Stripe (tokenized client-side via Stripe Elements in
// Payment.tsx). This endpoint only stores non-sensitive display metadata
// (last 4 digits), so the client is expected to send `last4`, not a full
// card/account number.
router.post('/methods', protect, asyncHandler(async (req, res) => {
  const { type, details } = req.body;

  if (!type || !details) {
    return res.status(400).json({ success: false, message: 'Type and details are required' });
  }

  const data = {
    id: crypto.randomUUID(),
    userId: req.user.id,
    type,
    mobileNumber: details.mobileNumber,
    accountTitle: details.accountTitle,
    cardName: details.cardName,
    expiryMonth: details.expiryMonth,
    expiryYear: details.expiryYear,
    cardBrand: details.cardBrand,
    bankName: details.bankName,
    branchCode: details.branchCode
  };

  if (type === 'card') {
    if (!/^\d{4}$/.test(details.last4 || '')) {
      return res.status(400).json({ success: false, message: 'Card last 4 digits are required' });
    }
    data.cardNumberMasked = `****${details.last4}`;
  } else if (type === 'bank') {
    if (!/^\d{4}$/.test(details.last4 || '')) {
      return res.status(400).json({ success: false, message: 'Account last 4 digits are required' });
    }
    data.accountNumberMasked = `****${details.last4}`;
  }

  const existingCount = await prisma.userPaymentMethod.count({ where: { userId: req.user.id } });
  data.isDefault = existingCount === 0;

  const method = await prisma.userPaymentMethod.create({ data });

  res.status(201).json({ success: true, data: serializePaymentMethod(method) });
}));

// @route   DELETE /api/v1/payments/methods/:id
router.delete('/methods/:id', protect, asyncHandler(async (req, res) => {
  const method = await prisma.userPaymentMethod.findFirst({
    where: { id: req.params.id, userId: req.user.id }
  });

  if (!method) {
    return res.status(404).json({ success: false, message: 'Payment method not found' });
  }

  await prisma.userPaymentMethod.delete({ where: { id: method.id } });

  if (method.isDefault) {
    const next = await prisma.userPaymentMethod.findFirst({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'asc' }
    });
    if (next) {
      await prisma.userPaymentMethod.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  }

  res.json({ success: true, message: 'Payment method removed' });
}));

// @route   PUT /api/v1/payments/methods/:id/default
router.put('/methods/:id/default', protect, asyncHandler(async (req, res) => {
  const method = await prisma.userPaymentMethod.findFirst({
    where: { id: req.params.id, userId: req.user.id }
  });

  if (!method) {
    return res.status(404).json({ success: false, message: 'Payment method not found' });
  }

  const [, updated] = await prisma.$transaction([
    prisma.userPaymentMethod.updateMany({ where: { userId: req.user.id }, data: { isDefault: false } }),
    prisma.userPaymentMethod.update({ where: { id: method.id }, data: { isDefault: true } })
  ]);

  res.json({ success: true, data: serializePaymentMethod(updated) });
}));

// @route   POST /api/v1/payments/create-intent
// Create a Stripe Payment Intent
router.post('/create-intent', protect, asyncHandler(async (req, res) => {
  const { bookingId, currency = 'pkr' } = req.body;

  if (!bookingId) {
    return res.status(400).json({ success: false, message: 'Booking ID is required' });
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { listing: { select: { id: true, title: true, ownerId: true } } }
  });
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  // Only the renter on this booking may pay for it
  if (booking.renterId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'Not authorized to pay for this booking' });
  }

  // The amount to charge always comes from the booking's own stored pricing,
  // never from the client, so it can't be tampered with.
  const amount = booking.pricingTotalAmount != null ? Number(booking.pricingTotalAmount) : 0;
  if (!amount || amount <= 0) {
    return res.status(400).json({ success: false, message: 'Booking has no valid amount to charge' });
  }

  const chargeCurrency = (booking.pricingCurrency || currency).toLowerCase();

  // Get the owner from the booking or from the listing
  const listingOwnerId = booking.ownerId || booking.listing?.ownerId;

  // Create Stripe Payment Intent
  const paymentIntent = await stripe.paymentIntents.create({
    amount: Math.round(amount * 100), // Stripe expects amount in smallest currency unit (paisa for PKR)
    currency: chargeCurrency,
    metadata: {
      bookingId,
      userId: req.user.id,
      userEmail: req.user.email
    },
    description: `Booking for ${booking.listing?.title}`
  });

  // Create payment record in database
  const payment = await prisma.payment.create({
    data: {
      id: crypto.randomUUID(),
      bookingId,
      payerId: req.user.id,
      payeeId: listingOwnerId || null,
      listingId: booking.listingId || null,
      method: 'stripe',
      status: 'pending',
      amountSubtotal: booking.pricingSubtotal,
      amountServiceFee: booking.pricingServiceFee,
      amountCommission: booking.pricingCommission,
      amountTotal: amount,
      amountCurrency: chargeCurrency.toUpperCase(),
      stripePaymentIntentId: paymentIntent.id
    }
  });

  res.json({
    success: true,
    data: {
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id
    }
  });
}));

// @route   POST /api/v1/payments/confirm
// Confirm payment after Stripe processes it
router.post('/confirm', protect, asyncHandler(async (req, res) => {
  const { paymentIntentId } = req.body;

  if (!paymentIntentId) {
    return res.status(400).json({ success: false, message: 'Payment Intent ID is required' });
  }

  // Retrieve payment intent from Stripe
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

  // Find payment record
  const payment = await prisma.payment.findUnique({ where: { stripePaymentIntentId: paymentIntentId } });

  if (!payment) {
    return res.status(404).json({ success: false, message: 'Payment record not found' });
  }

  // Update payment status based on Stripe status
  if (paymentIntent.status === 'succeeded') {
    const updated = await prisma.$transaction(async (tx) => {
      const payoutAmount = ownerEarnings(payment);

      let booking = null;
      if (payment.bookingId) {
        booking = await tx.booking.update({
          where: { id: payment.bookingId },
          data: { paymentStatus: 'paid', status: 'completed', completedAt: new Date() }
        });
      }

      return tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'completed',
          completedAt: new Date(),
          transactionId: paymentIntent.id,
          payoutAmount,
          payoutStatus: 'pending',
          // Ensure payee is set (owner of the listing) if it wasn't already
          ...(booking && !payment.payeeId ? { payeeId: booking.ownerId } : {})
        }
      });
    });

    return res.json({
      success: true,
      status: 'succeeded',
      message: 'Payment successful',
      data: serializePayment(updated)
    });
  } else if (paymentIntent.status === 'requires_payment_method' || paymentIntent.status === 'canceled') {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });

    return res.json({
      success: false,
      status: paymentIntent.status,
      message: 'Payment failed or was canceled'
    });
  } else {
    return res.json({
      success: false,
      status: paymentIntent.status,
      message: `Payment status: ${paymentIntent.status}`
    });
  }
}));

// @route   GET /api/v1/payments/status/:paymentIntentId
// Check payment status
router.get('/status/:paymentIntentId', protect, asyncHandler(async (req, res) => {
  const { paymentIntentId } = req.params;

  const payment = await prisma.payment.findUnique({ where: { stripePaymentIntentId: paymentIntentId } });

  if (!payment) {
    return res.status(404).json({ success: false, message: 'Payment not found' });
  }

  const isPayer = payment.payerId === req.user.id;
  const isPayee = payment.payeeId === req.user.id;
  if (!isPayer && !isPayee && !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Not authorized to view this payment' });
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

  res.json({
    success: true,
    data: {
      stripeStatus: paymentIntent.status,
      paymentRecord: serializePayment(payment)
    }
  });
}));

// @route   GET /api/v1/payments/:id
router.get('/:id', protect, asyncHandler(async (req, res) => {
  const payment = await prisma.payment.findUnique({
    where: { id: req.params.id },
    include: PAYMENT_DETAIL_INCLUDE
  });

  if (!payment) {
    return res.status(404).json({ success: false, message: 'Payment not found' });
  }

  const isPayer = payment.payerId === req.user.id;
  const isPayee = payment.payeeId === req.user.id;
  if (!isPayer && !isPayee && !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Not authorized to view this payment' });
  }

  res.json({ success: true, data: serializePayment(payment) });
}));

// Note: the Stripe webhook handler lives in app.js, registered before the
// global express.json() middleware — Stripe signature verification requires
// the raw request body, which wouldn't be available if the route were mounted
// here (json() would already have parsed and consumed it by the time a request
// reaches this router).

module.exports = router;
