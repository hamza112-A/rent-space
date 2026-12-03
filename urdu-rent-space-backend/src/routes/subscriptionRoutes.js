const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { protect } = require('../middleware/auth');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');
const { SUBSCRIPTION_PLANS } = require('../config/subscriptionPlans');

// Paid tiers an owner can subscribe/upgrade to (free is the default, not purchasable).
const PAID_PLAN_IDS = ['plus', 'pro', 'business'];

// Featured-listing credits reset monthly on the subscription's billing cycle.
const oneMonthFromNow = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d;
};

const featureColumns = (features) => ({
  featurePrioritySupport: features.prioritySupport,
  featureEnhancedVisibility: features.enhancedVisibility,
  featureAnalytics: features.analytics,
  featureFeaturedBadge: features.featuredBadge,
  featureTopVisibility: features.topVisibility,
  featureStorefront: features.storefront,
  featureTeamAccounts: features.teamAccounts
});

// @route   GET /api/v1/subscriptions/plans
// Get all subscription plans
router.get('/plans', asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: Object.values(SUBSCRIPTION_PLANS)
  });
}));

// @route   GET /api/v1/subscriptions/current
// Get current user's subscription
router.get('/current', protect, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  const currentPlan = user.subscriptionPlan || 'free';
  const planDetails = SUBSCRIPTION_PLANS[currentPlan] || SUBSCRIPTION_PLANS.free;

  // If user's subscription data doesn't match plan details, sync it
  const needsSync =
    user.subscriptionMaxListings !== planDetails.maxListings ||
    user.subscriptionListingDurationHrs !== planDetails.listingDuration ||
    Number(user.subscriptionCommissionRate) !== planDetails.commissionRate;

  let current = user;
  if (needsSync) {
    current = await prisma.user.update({
      where: { id: user.id },
      data: {
        subscriptionPlan: currentPlan,
        subscriptionMaxListings: planDetails.maxListings,
        subscriptionListingDurationHrs: planDetails.listingDuration,
        subscriptionCommissionRate: planDetails.commissionRate,
        ...featureColumns(planDetails.features)
      }
    });
  }

  res.json({
    success: true,
    data: {
      plan: currentPlan,
      status: current.subscriptionStatus || 'active',
      startDate: current.subscriptionStartDate,
      endDate: current.subscriptionEndDate,
      autoRenew: current.subscriptionAutoRenew || false,
      maxListings: planDetails.maxListings,
      listingDuration: planDetails.listingDuration,
      commissionRate: planDetails.commissionRate,
      featuredCredits: { total: current.featuredCreditsTotal, used: current.featuredCreditsUsed },
      features: planDetails.features,
      planDetails
    }
  });
}));

// @route   POST /api/v1/subscriptions/sync
// Sync user subscription with plan details (admin or self)
router.post('/sync', protect, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  const currentPlan = user.subscriptionPlan || 'free';
  const planDetails = SUBSCRIPTION_PLANS[currentPlan] || SUBSCRIPTION_PLANS.free;

  const data = {
    subscriptionPlan: currentPlan,
    subscriptionStatus: user.subscriptionStatus || 'active',
    subscriptionStartDate: user.subscriptionStartDate || new Date(),
    subscriptionMaxListings: planDetails.maxListings,
    subscriptionListingDurationHrs: planDetails.listingDuration,
    subscriptionCommissionRate: planDetails.commissionRate,
    ...featureColumns(planDetails.features)
  };

  // Only (re-)initialize featured credits the first time this user is
  // synced — once set, resyncing shouldn't reset an owner's used/remaining
  // credit count.
  if (!user.featuredCreditsResetAt) {
    data.featuredCreditsTotal = planDetails.featuredCredits;
    data.featuredCreditsUsed = 0;
    data.featuredCreditsResetAt = oneMonthFromNow();
  }

  const updated = await prisma.user.update({ where: { id: user.id }, data });

  res.json({
    success: true,
    message: 'Subscription synced successfully',
    data: {
      plan: updated.subscriptionPlan,
      maxListings: updated.subscriptionMaxListings,
      listingDuration: updated.subscriptionListingDurationHrs,
      commissionRate: updated.subscriptionCommissionRate,
      features: planDetails.features
    }
  });
}));

// @route   POST /api/v1/subscriptions/subscribe
// Subscribe to a plan
router.post('/subscribe', protect, asyncHandler(async (req, res) => {
  const { planId, paymentIntentId } = req.body;

  if (!planId || !PAID_PLAN_IDS.includes(planId)) {
    return res.status(400).json({
      success: false,
      message: `Valid plan ID is required (${PAID_PLAN_IDS.join(', ')})`
    });
  }

  const plan = SUBSCRIPTION_PLANS[planId];

  // For paid plans, verify payment
  if (plan.price > 0) {
    if (!paymentIntentId) {
      return res.status(400).json({
        success: false,
        message: 'Payment is required for this plan'
      });
    }

    // Verify payment was successful
    const payment = await prisma.payment.findFirst({
      where: { stripePaymentIntentId: paymentIntentId, payerId: req.user.id, status: 'completed' }
    });

    if (!payment) {
      return res.status(400).json({
        success: false,
        message: 'Payment verification failed'
      });
    }
  }

  // Calculate subscription end date (1 month from now)
  const startDate = new Date();
  const endDate = new Date();
  endDate.setMonth(endDate.getMonth() + 1);

  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      subscriptionPlan: planId,
      subscriptionStatus: 'active',
      subscriptionStartDate: startDate,
      subscriptionEndDate: endDate,
      subscriptionAutoRenew: false,
      subscriptionMaxListings: plan.maxListings,
      subscriptionListingDurationHrs: plan.listingDuration,
      subscriptionCommissionRate: plan.commissionRate,
      featuredCreditsTotal: plan.featuredCredits,
      featuredCreditsUsed: 0,
      featuredCreditsResetAt: endDate,
      ...featureColumns(plan.features)
    }
  });

  res.json({
    success: true,
    message: `Successfully subscribed to ${plan.name} plan`,
    data: {
      plan: updated.subscriptionPlan,
      status: updated.subscriptionStatus,
      startDate: updated.subscriptionStartDate,
      endDate: updated.subscriptionEndDate,
      features: plan.features
    }
  });
}));

// @route   POST /api/v1/subscriptions/cancel
// Cancel subscription (reverts to free plan at end of period)
router.post('/cancel', protect, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (user.subscriptionPlan === 'free') {
    return res.status(400).json({
      success: false,
      message: 'You are already on the free plan'
    });
  }

  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: { subscriptionAutoRenew: false, subscriptionStatus: 'cancelled' }
  });

  res.json({
    success: true,
    message: 'Subscription cancelled. You will retain access until the end of your billing period.',
    data: {
      plan: updated.subscriptionPlan,
      status: updated.subscriptionStatus,
      endDate: updated.subscriptionEndDate
    }
  });
}));

// @route   POST /api/v1/subscriptions/create-payment
// Create payment intent for subscription
router.post('/create-payment', protect, asyncHandler(async (req, res) => {
  const { planId } = req.body;

  if (!planId || !PAID_PLAN_IDS.includes(planId)) {
    return res.status(400).json({
      success: false,
      message: `Valid plan ID is required (${PAID_PLAN_IDS.join(', ')})`
    });
  }

  const plan = SUBSCRIPTION_PLANS[planId];
  const config = require('../config/env');
  const stripe = require('stripe')(config.STRIPE_SECRET_KEY);

  // Create Stripe Payment Intent
  const paymentIntent = await stripe.paymentIntents.create({
    amount: plan.price * 100, // Convert to paisa
    currency: 'pkr',
    metadata: {
      userId: req.user.id,
      planId,
      type: 'subscription'
    },
    description: `${plan.name} Plan Subscription`
  });

  // Create payment record
  const payment = await prisma.payment.create({
    data: {
      id: crypto.randomUUID(),
      payerId: req.user.id,
      method: 'stripe',
      status: 'pending',
      amountSubtotal: plan.price,
      amountTotal: plan.price,
      amountCurrency: 'PKR',
      stripePaymentIntentId: paymentIntent.id,
      description: `${plan.name} Plan Subscription`
    }
  });

  res.json({
    success: true,
    data: {
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      amount: plan.price
    }
  });
}));

// @route   GET /api/v1/subscriptions/check-limits
// Check if user can create more listings
router.get('/check-limits', protect, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  const activeListings = await prisma.listing.count({
    where: { ownerId: req.user.id, status: 'active' }
  });

  const maxListings = user.subscriptionMaxListings;
  const canCreateListing = maxListings === -1 || activeListings < maxListings;

  res.json({
    success: true,
    data: {
      plan: user.subscriptionPlan,
      activeListings,
      maxListings: maxListings === -1 ? 'Unlimited' : maxListings,
      canCreateListing,
      listingDuration: user.subscriptionListingDurationHrs
    }
  });
}));

module.exports = router;
module.exports.SUBSCRIPTION_PLANS = SUBSCRIPTION_PLANS;
