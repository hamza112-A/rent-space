const crypto = require('crypto');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const config = require('../config/env');

const stripe = require('stripe')(config.STRIPE_SECRET_KEY);

// Stripe Connect isn't available for Pakistan-based accounts (Pakistan isn't
// a Stripe Connect-supported country), so this only ever runs in Stripe test
// mode against a supported test country. It exists so the automated-payout
// flow has something real to develop and demo against; the payout rail that
// will actually work for Pakistani owners is the manual one below
// (bank_transfer/jazzcash/easypaisa, processed by an admin). See
// docs/redesign/08-earnings.md.
const STRIPE_CONNECT_COUNTRY = config.STRIPE_CONNECT_COUNTRY;

// Earnings = what the owner is actually owed: subtotal minus the platform's
// tiered commission, not the gross amount the borrower paid (amountTotal,
// which also includes the borrower's service fee). Summing (subtotal) and
// (commission) separately and subtracting afterward is equivalent to
// summing the per-row difference, since subtraction distributes over sum —
// same identity used for the average below.
const netEarnings = (sum) => Number(sum.amountSubtotal || 0) - Number(sum.amountCommission || 0);

// @desc    Get earnings summary
// @route   GET /api/v1/earnings/summary
// @access  Private (Owner only)
const getEarningsSummary = asyncHandler(async (req, res, next) => {
  const { period = 'month' } = req.query;
  const userId = req.user.id;

  // Calculate date range based on period
  let startDate = new Date();
  switch (period) {
    case 'week':
      startDate.setDate(startDate.getDate() - 7);
      break;
    case 'month':
      startDate.setMonth(startDate.getMonth() - 1);
      break;
    case 'year':
      startDate.setFullYear(startDate.getFullYear() - 1);
      break;
    default:
      startDate = new Date(0); // All time
  }

  const thisMonthStart = new Date();
  thisMonthStart.setDate(1);
  thisMonthStart.setHours(0, 0, 0, 0);

  const lastMonthStart = new Date(thisMonthStart);
  lastMonthStart.setMonth(lastMonthStart.getMonth() - 1);

  const sixMonthsAgo = new Date(Date.now() - 6 * 30 * 24 * 60 * 60 * 1000);

  const [periodAgg, pendingAgg, availableBalance, thisMonthAgg, lastMonthAgg, chartRows] = await Promise.all([
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed', createdAt: { gte: startDate } },
      _sum: { amountSubtotal: true, amountCommission: true },
      _count: true
    }),
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed', payoutStatus: { in: ['pending', 'processing'] } },
      _sum: { payoutAmount: true }
    }),
    calculateAvailableBalance(userId),
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed', createdAt: { gte: thisMonthStart } },
      _sum: { amountSubtotal: true, amountCommission: true },
      _count: true
    }),
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed', createdAt: { gte: lastMonthStart, lt: thisMonthStart } },
      _sum: { amountSubtotal: true, amountCommission: true }
    }),
    // Prisma has no query-builder support for GROUP BY date_trunc(...), so
    // this one time-bucketed chart query stays raw SQL (see migration plan).
    prisma.$queryRaw`
      SELECT date_trunc('month', created_at) AS month,
             SUM(amount_subtotal - amount_commission)::float8 AS amount
      FROM payments
      WHERE payee_id = ${userId}::uuid
        AND status = 'completed'
        AND created_at >= ${sixMonthsAgo}
      GROUP BY month
      ORDER BY month ASC
    `
  ]);

  const totalEarnings = netEarnings(periodAgg._sum);
  const totalTransactions = periodAgg._count;
  const pendingPayout = Number(pendingAgg._sum.payoutAmount || 0);

  const monthlyEarnings = netEarnings(thisMonthAgg._sum);
  const monthlyBookings = thisMonthAgg._count;
  const lastMonthEarnings = netEarnings(lastMonthAgg._sum);
  const growth = lastMonthEarnings > 0
    ? Math.round(((monthlyEarnings - lastMonthEarnings) / lastMonthEarnings) * 1000) / 10
    : (monthlyEarnings > 0 ? 100 : 0);

  res.status(200).json({
    success: true,
    data: {
      totalEarnings,
      totalTransactions,
      pendingPayout,
      availableBalance,
      currency: 'PKR',
      thisMonth: {
        earnings: monthlyEarnings,
        bookings: monthlyBookings,
        growth
      },
      chart: chartRows.map((row) => ({
        date: row.month.toISOString().slice(0, 10),
        amount: Number(row.amount)
      }))
    }
  });
});

// @desc    Get earnings transactions
// @route   GET /api/v1/earnings/transactions
// @access  Private (Owner only)
const getEarningsTransactions = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  // `type` is accepted for API compatibility but ignored: Payment has no
  // `type` column, so the old Mongo version's `type` filter was already a
  // no-op for anything other than the default 'all'.

  const where = { payeeId: req.user.id };

  const [transactions, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        booking: { select: { id: true, startDate: true, endDate: true } },
        listing: { select: { id: true, title: true, images: { orderBy: { order: 'asc' } } } },
        payer: { select: { id: true, fullName: true } }
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: Number(limit)
    }),
    prisma.payment.count({ where })
  ]);

  const formattedTransactions = transactions.map((t) => ({
    id: t.id,
    type: 'earning',
    amount: Number(t.amountSubtotal) - Number(t.amountCommission),
    status: t.status,
    payoutStatus: t.payoutStatus,
    createdAt: t.createdAt,
    bookingId: { listing: t.listing }
  }));

  res.status(200).json({
    success: true,
    data: {
      transactions: formattedTransactions,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit)
      }
    }
  });
});

// @desc    Request payout of the full available balance
// @route   POST /api/v1/earnings/payout
// @access  Private (Owner only)
//
// Payouts are all-or-nothing (the full available balance) rather than an
// arbitrary amount, so a payout always cleanly matches a set of completed
// Payment records — no partial-payment ledger bookkeeping to get wrong.
const requestPayout = asyncHandler(async (req, res, next) => {
  const { method } = req.body;
  const userId = req.user.id;

  if (!method || !['stripe', 'bank_transfer', 'jazzcash', 'easypaisa'].includes(method)) {
    return next(new ErrorResponse('Valid payout method is required', 400));
  }

  const availableBalance = await calculateAvailableBalance(userId);

  if (availableBalance <= 0) {
    return next(new ErrorResponse('No available balance to pay out', 400));
  }

  const amount = Math.round(availableBalance * 100) / 100;

  if (method === 'stripe') {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { stripeConnectAccountId: true, stripeConnectPayoutsEnabled: true }
    });

    if (!user.stripeConnectAccountId || !user.stripeConnectPayoutsEnabled) {
      return next(new ErrorResponse('Complete Stripe onboarding before requesting a Stripe payout', 400));
    }

    let payout = await prisma.payout.create({
      data: {
        id: crypto.randomUUID(),
        userId,
        amount,
        currency: 'PKR',
        method: 'stripe',
        status: 'processing',
        destination: { accountId: user.stripeConnectAccountId }
      }
    });

    try {
      const transfer = await stripe.transfers.create({
        amount: Math.round(amount * 100),
        currency: 'pkr',
        destination: user.stripeConnectAccountId,
        description: `MyRental payout ${payout.id}`,
        metadata: { payoutId: payout.id, userId }
      });

      payout = await prisma.payout.update({
        where: { id: payout.id },
        data: { stripeTransferId: transfer.id, status: 'paid', processedAt: new Date() }
      });

      await attachPayoutToPayments(userId, payout.id, 'completed', 'stripe');

      return res.status(200).json({
        success: true,
        data: { payoutId: payout.id, amount, status: payout.status }
      });
    } catch (err) {
      await prisma.payout.update({
        where: { id: payout.id },
        data: { status: 'failed', failureReason: err.message }
      });
      return next(new ErrorResponse(`Stripe payout failed: ${err.message}`, 502));
    }
  }

  // Manual rails: no gateway integration exists for these yet, so the payout
  // is recorded as pending until an admin actually sends the money outside
  // the platform and marks it paid.
  const payoutMethodOnFile = await prisma.userPayoutMethod.findFirst({ where: { userId, type: method } });
  if (!payoutMethodOnFile) {
    return next(new ErrorResponse(`Add a ${method.replace('_', ' ')} payout method before requesting a payout`, 400));
  }

  const payout = await prisma.payout.create({
    data: {
      id: crypto.randomUUID(),
      userId,
      amount,
      currency: 'PKR',
      method,
      status: 'pending',
      destination: {
        mobileNumber: payoutMethodOnFile.mobileNumber,
        accountTitle: payoutMethodOnFile.accountTitle,
        bankName: payoutMethodOnFile.bankName,
        accountNumber: payoutMethodOnFile.accountNumberMasked,
        branchCode: payoutMethodOnFile.branchCode
      }
    }
  });

  await attachPayoutToPayments(userId, payout.id, 'processing', method);

  res.status(200).json({
    success: true,
    data: {
      payoutId: payout.id,
      amount,
      status: 'pending',
      note: 'This payout method is processed manually by our team, typically within 1-3 business days.'
    }
  });
});

const serializePayoutMethod = (m) => ({
  id: m.id,
  type: m.type,
  details: {
    mobileNumber: m.mobileNumber,
    accountTitle: m.accountTitle,
    bankName: m.bankName,
    accountNumber: m.accountNumberMasked,
    branchCode: m.branchCode
  },
  isDefault: m.isDefault,
  createdAt: m.createdAt
});

// @desc    Get payout methods (bank/jazzcash/easypaisa on file)
// @route   GET /api/v1/earnings/payout-methods
// @access  Private (Owner only)
const getPayoutMethods = asyncHandler(async (req, res) => {
  const methods = await prisma.userPayoutMethod.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'asc' }
  });

  res.status(200).json({ success: true, data: methods.map(serializePayoutMethod) });
});

// @desc    Add payout method
// @route   POST /api/v1/earnings/payout-methods
// @access  Private (Owner only)
const addPayoutMethod = asyncHandler(async (req, res, next) => {
  const { type, details, isDefault } = req.body;

  if (!type || !['bank_transfer', 'jazzcash', 'easypaisa'].includes(type)) {
    return next(new ErrorResponse('Valid payout method type is required', 400));
  }

  if (!details || typeof details !== 'object') {
    return next(new ErrorResponse('Payout method details are required', 400));
  }

  const existingCount = await prisma.userPayoutMethod.count({ where: { userId: req.user.id } });

  if (isDefault && existingCount > 0) {
    await prisma.userPayoutMethod.updateMany({ where: { userId: req.user.id }, data: { isDefault: false } });
  }

  const method = await prisma.userPayoutMethod.create({
    data: {
      id: crypto.randomUUID(),
      userId: req.user.id,
      type,
      mobileNumber: details.mobileNumber,
      accountTitle: details.accountTitle,
      bankName: details.bankName,
      accountNumberMasked: details.accountNumber,
      branchCode: details.branchCode,
      isDefault: Boolean(isDefault) || existingCount === 0
    }
  });

  res.status(201).json({ success: true, data: serializePayoutMethod(method) });
});

// @desc    Delete a payout method
// @route   DELETE /api/v1/earnings/payout-methods/:id
// @access  Private (Owner only)
const deletePayoutMethod = asyncHandler(async (req, res, next) => {
  const method = await prisma.userPayoutMethod.findFirst({
    where: { id: req.params.id, userId: req.user.id }
  });

  if (!method) {
    return next(new ErrorResponse('Payout method not found', 404));
  }

  await prisma.userPayoutMethod.delete({ where: { id: method.id } });

  if (method.isDefault) {
    const promoted = await prisma.userPayoutMethod.findFirst({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'asc' }
    });
    if (promoted) {
      await prisma.userPayoutMethod.update({ where: { id: promoted.id }, data: { isDefault: true } });
    }
  }

  res.status(200).json({ success: true, message: 'Payout method removed' });
});

// @desc    Get Stripe Connect onboarding status
// @route   GET /api/v1/earnings/connect/status
// @access  Private (Owner only)
const getConnectStatus = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { stripeConnectAccountId: true, stripeConnectPayoutsEnabled: true, stripeConnectDetailsSubmitted: true }
  });

  res.status(200).json({
    success: true,
    data: {
      connected: !!user.stripeConnectAccountId,
      payoutsEnabled: !!user.stripeConnectPayoutsEnabled,
      detailsSubmitted: !!user.stripeConnectDetailsSubmitted
    }
  });
});

// @desc    Start (or resume) Stripe Connect Express onboarding
// @route   POST /api/v1/earnings/connect/onboard
// @access  Private (Owner only)
const createConnectOnboardingLink = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { id: true, email: true, stripeConnectAccountId: true }
  });
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  let accountId = user.stripeConnectAccountId;

  if (!accountId) {
    const account = await stripe.accounts.create({
      type: 'express',
      country: STRIPE_CONNECT_COUNTRY,
      email: user.email,
      capabilities: {
        transfers: { requested: true }
      },
      business_type: 'individual',
      metadata: { userId: user.id }
    });

    accountId = account.id;
    await prisma.user.update({
      where: { id: user.id },
      data: { stripeConnectAccountId: accountId, stripeConnectCountry: STRIPE_CONNECT_COUNTRY, stripeConnectUpdatedAt: new Date() }
    });
  }

  const accountLink = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: `${frontendUrl}/dashboard?tab=earnings&connect=refresh`,
    return_url: `${frontendUrl}/dashboard?tab=earnings&connect=return`,
    type: 'account_onboarding'
  });

  res.status(200).json({
    success: true,
    data: { url: accountLink.url }
  });
});

// Helper: sync a user's Stripe Connect account status from Stripe. Called
// after onboarding return and can also be wired to an `account.updated`
// webhook later for real-time sync.
const syncConnectStatus = async (userId) => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { stripeConnectAccountId: true } });
  if (!user?.stripeConnectAccountId) return null;

  const account = await stripe.accounts.retrieve(user.stripeConnectAccountId);

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      stripeConnectDetailsSubmitted: !!account.details_submitted,
      stripeConnectPayoutsEnabled: !!account.payouts_enabled,
      stripeConnectChargesEnabled: !!account.charges_enabled,
      stripeConnectUpdatedAt: new Date()
    },
    select: {
      stripeConnectAccountId: true,
      stripeConnectCountry: true,
      stripeConnectDetailsSubmitted: true,
      stripeConnectPayoutsEnabled: true,
      stripeConnectChargesEnabled: true,
      stripeConnectUpdatedAt: true
    }
  });

  return {
    accountId: updated.stripeConnectAccountId,
    country: updated.stripeConnectCountry,
    detailsSubmitted: updated.stripeConnectDetailsSubmitted,
    payoutsEnabled: updated.stripeConnectPayoutsEnabled,
    chargesEnabled: updated.stripeConnectChargesEnabled,
    updatedAt: updated.stripeConnectUpdatedAt
  };
};

// @desc    Re-sync Stripe Connect account status (called after onboarding return)
// @route   POST /api/v1/earnings/connect/sync
// @access  Private (Owner only)
const refreshConnectStatus = asyncHandler(async (req, res, next) => {
  const status = await syncConnectStatus(req.user.id);

  if (!status) {
    return next(new ErrorResponse('No Stripe Connect account found', 404));
  }

  res.status(200).json({ success: true, data: status });
});

// Mark completed Payments (payee=user, payoutStatus: pending) as belonging
// to this payout, and move them to the given status. Since requestPayout
// always pays out the full available balance, this exactly covers every
// pending-payout payment for the user.
const attachPayoutToPayments = async (userId, payoutId, status, method) => {
  return prisma.payment.updateMany({
    where: { payeeId: userId, status: 'completed', payoutStatus: 'pending' },
    data: {
      payoutStatus: status,
      payoutMethod: method,
      payoutId,
      ...(status === 'completed' ? { payoutProcessedAt: new Date() } : {})
    }
  });
};

// Helper function to calculate available balance: net earnings from
// completed bookings, minus anything already pending/processing/paid out.
const calculateAvailableBalance = async (userId) => {
  const [totals, accounted] = await Promise.all([
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed' },
      _sum: { amountSubtotal: true, amountCommission: true }
    }),
    prisma.payment.aggregate({
      where: { payeeId: userId, status: 'completed', payoutStatus: { in: ['processing', 'completed'] } },
      _sum: { payoutAmount: true }
    })
  ]);

  const earnings = netEarnings(totals._sum);
  const accountedFor = Number(accounted._sum.payoutAmount || 0);

  return earnings - accountedFor;
};

module.exports = {
  getEarningsSummary,
  getEarningsTransactions,
  requestPayout,
  getPayoutMethods,
  addPayoutMethod,
  deletePayoutMethod,
  getConnectStatus,
  createConnectOnboardingLink,
  refreshConnectStatus
};
