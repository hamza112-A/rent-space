const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { protect, adminOnly, requireAdminRole } = require('../middleware/auth');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');
const { logAdminAction } = require('../utils/adminAudit');
const userService = require('../services/userService');
const { CATEGORY_INCLUDE, serializeCategory } = require('./categoryRoutes');

// Baseline: every route below requires at least SOME admin role.
// requireAdminRole(...) per-route/group narrows that further to specific
// roles. See docs/redesign/11-admin-panel.md.
router.use(protect, adminOnly);

// ==================== DASHBOARD ====================
router.get('/dashboard', requireAdminRole('support', 'finance'), asyncHandler(async (req, res) => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers, newUsersThisMonth, totalListings, activeListings,
    totalBookings, pendingBookings, completedBookings,
    revenueAgg, pendingVerifications
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    prisma.listing.count(),
    prisma.listing.count({ where: { status: 'active' } }),
    prisma.booking.count(),
    prisma.booking.count({ where: { status: 'pending' } }),
    prisma.booking.count({ where: { status: 'completed' } }),
    // Platform revenue = borrower service fee + owner-side commission, not
    // amountTotal (which is GMV — it also includes the subtotal that gets
    // paid out to the owner). See docs/redesign/01-business-model.md.
    prisma.payment.aggregate({ where: { status: 'completed' }, _sum: { amountServiceFee: true, amountCommission: true } }),
    prisma.user.count({ where: { OR: [{ identityStatus: 'pending' }, { biometricStatus: 'pending' }] } })
  ]);

  const [recentUsers, recentBookings] = await Promise.all([
    prisma.user.findMany({
      select: { id: true, fullName: true, email: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 5
    }),
    prisma.booking.findMany({
      include: { listing: { select: { title: true } }, renter: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5
    })
  ]);

  const totalRevenue = Number(revenueAgg._sum.amountServiceFee || 0) + Number(revenueAgg._sum.amountCommission || 0);

  res.json({
    success: true,
    data: {
      stats: { totalUsers, newUsersThisMonth, totalListings, activeListings, totalBookings, pendingBookings, completedBookings, totalRevenue, pendingVerifications },
      recentUsers,
      recentBookings
    }
  });
}));

// ==================== USER MANAGEMENT ====================
router.get('/users', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, search, status, role } = req.query;
  const where = {};
  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search, mode: 'insensitive' } }
    ];
  }
  if (status) where.status = status;
  if (role) where.role = role;

  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, skip: (page - 1) * limit, take: Number(limit), orderBy: { createdAt: 'desc' } }),
    prisma.user.count({ where })
  ]);

  res.json({
    success: true,
    data: users.map(userService.serializeUser),
    pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) }
  });
}));

router.get('/users/:id', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const [listingsCount, bookingsCount] = await Promise.all([
    prisma.listing.count({ where: { ownerId: user.id } }),
    prisma.booking.count({ where: { OR: [{ renterId: user.id }, { ownerId: user.id }] } })
  ]);

  res.json({ success: true, data: { ...userService.serializeUser(user), listingsCount, bookingsCount } });
}));

router.put('/users/:id/status', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { status, reason } = req.body;
  if (!['active', 'suspended', 'banned'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });

  const data = { status };
  if (status === 'suspended') {
    data.suspensionReason = reason;
    data.suspensionExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  }

  let user;
  try {
    user = await prisma.user.update({ where: { id: req.params.id }, data });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'User not found' });
    throw err;
  }

  logAdminAction(req, { action: `User status set to ${status}`, targetType: 'user', targetId: user.id, details: { status, reason } });
  res.json({ success: true, data: userService.serializeUser(user), message: `User ${status} successfully` });
}));

router.put('/users/:id/verify', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { type } = req.body;
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const data = {};
  if (type === 'email') { data.emailVerified = true; data.emailVerifiedAt = new Date(); }
  else if (type === 'phone') { data.phoneVerified = true; data.phoneVerifiedAt = new Date(); }
  else if (type === 'identity') { data.identityVerified = true; data.identityStatus = 'approved'; data.identityVerifiedAt = new Date(); }
  else if (type === 'biometric') { data.biometricVerified = true; data.biometricStatus = 'approved'; data.biometricVerifiedAt = new Date(); }

  const updated = await prisma.user.update({ where: { id: user.id }, data });
  logAdminAction(req, { action: `${type} manually verified`, targetType: 'user', targetId: user.id, details: { type } });
  res.json({ success: true, data: userService.serializeUser(updated), message: `${type} verified successfully` });
}));

// Legacy boolean admin toggle — kept for any old callers, but new code
// should use /users/:id/admin-role below for granular roles.
router.put('/users/:id/role', requireAdminRole(), asyncHandler(async (req, res) => {
  const { isAdmin } = req.body;
  if (req.params.id === req.user.id && !isAdmin) return res.status(400).json({ success: false, message: 'Cannot remove your own admin status' });

  let user;
  try {
    user = await prisma.user.update({ where: { id: req.params.id }, data: { isAdmin } });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'User not found' });
    throw err;
  }

  logAdminAction(req, { action: `isAdmin set to ${isAdmin}`, targetType: 'user', targetId: user.id, details: { isAdmin } });
  res.json({ success: true, data: userService.serializeUser(user) });
}));

// Set a user's granular admin role — superadmin only, since this is the
// permission-granting action itself. See docs/redesign/11-admin-panel.md.
router.put('/users/:id/admin-role', requireAdminRole(), asyncHandler(async (req, res) => {
  const { adminRole } = req.body;
  if (!['none', 'support', 'finance', 'superadmin'].includes(adminRole)) {
    return res.status(400).json({ success: false, message: 'Invalid admin role' });
  }
  if (req.params.id === req.user.id && adminRole !== 'superadmin') {
    return res.status(400).json({ success: false, message: 'Cannot downgrade your own admin role' });
  }

  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const previousRole = user.adminRole;
  const updated = await prisma.user.update({ where: { id: user.id }, data: { adminRole } });

  logAdminAction(req, {
    action: `Admin role changed: ${previousRole} → ${adminRole}`,
    targetType: 'user',
    targetId: user.id,
    details: { previousRole, newRole: adminRole }
  });

  res.json({ success: true, data: { id: updated.id, fullName: updated.fullName, adminRole: updated.adminRole } });
}));

router.delete('/users/:id', requireAdminRole(), asyncHandler(async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ success: false, message: 'Cannot delete your own account' });
  const user = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const userId = user.id;

  const [ownedListings, ownedOrg] = await Promise.all([
    prisma.listing.findMany({ where: { ownerId: userId }, select: { id: true } }),
    prisma.organization.findUnique({ where: { ownerId: userId }, select: { id: true } })
  ]);
  const listingIds = ownedListings.map((l) => l.id);

  const bookings = await prisma.booking.findMany({
    where: { OR: [{ renterId: userId }, { ownerId: userId }, { listingId: { in: listingIds } }] },
    select: { id: true }
  });
  const bookingIds = bookings.map((b) => b.id);

  const conversations = await prisma.conversation.findMany({
    where: { OR: [{ participants: { some: { userId } } }, { listingId: { in: listingIds } }] },
    select: { id: true }
  });
  const conversationIds = conversations.map((c) => c.id);

  // Delete in FK-safe order (children before the rows they RESTRICT), all
  // in one transaction — the old Mongo version did these as separate
  // non-atomic deletes with no referential integrity to get wrong.
  await prisma.$transaction(async (tx) => {
    await tx.review.deleteMany({
      where: { OR: [{ reviewerId: userId }, { revieweeId: userId }, { listingId: { in: listingIds } }, { bookingId: { in: bookingIds } }] }
    });
    await tx.dispute.deleteMany({
      where: { OR: [{ complainantId: userId }, { respondentId: userId }, { bookingId: { in: bookingIds } }, { listingId: { in: listingIds } }] }
    });
    await tx.payment.deleteMany({
      where: { OR: [{ payerId: userId }, { payeeId: userId }, { bookingId: { in: bookingIds } }, { listingId: { in: listingIds } }] }
    });
    // Cascades participants/unreadCounts/messages/attachments automatically.
    await tx.conversation.deleteMany({ where: { id: { in: conversationIds } } });
    // Cascades extensions/checkin/checkout/damage photos/special requests.
    await tx.booking.deleteMany({ where: { id: { in: bookingIds } } });
    // Cascades images/videos/timeSlots/fees/safety guidelines/favorites.
    await tx.listing.deleteMany({ where: { ownerId: userId } });
    // A Business-tier owner's team organization — cascades memberships and
    // sets member users' organizationId to null automatically.
    if (ownedOrg) {
      await tx.organization.delete({ where: { id: ownedOrg.id } });
    }
    await tx.user.delete({ where: { id: userId } });
  });

  logAdminAction(req, { action: 'User deleted', targetType: 'user', targetId: userId, details: { email: user.email } });

  res.json({ success: true, message: 'User and associated data deleted successfully' });
}));

// ==================== LISTING MANAGEMENT ====================
router.get('/listings', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, status, category, search } = req.query;
  const where = {};
  if (status) where.status = status;
  if (category) where.category = category;
  if (search) {
    where.OR = [
      { title: { contains: search, mode: 'insensitive' } },
      { titleUrdu: { contains: search, mode: 'insensitive' } }
    ];
  }

  const [listings, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      include: { owner: { select: { id: true, fullName: true, email: true, phone: true } } },
      skip: (page - 1) * limit,
      take: Number(limit),
      orderBy: { createdAt: 'desc' }
    }),
    prisma.listing.count({ where })
  ]);

  res.json({ success: true, data: listings, pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) } });
}));

router.put('/listings/:id/status', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { status, reason } = req.body;
  if (!['active', 'paused', 'rejected', 'deleted'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });

  let listing;
  try {
    listing = await prisma.listing.update({
      where: { id: req.params.id },
      data: { status, rejectionReason: reason },
      include: { owner: { select: { id: true, fullName: true, email: true } } }
    });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Listing not found' });
    throw err;
  }

  logAdminAction(req, { action: `Listing status set to ${status}`, targetType: 'listing', targetId: listing.id, details: { status, reason } });
  res.json({ success: true, data: listing });
}));

router.put('/listings/:id/verify', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { verified } = req.body;

  let listing;
  try {
    listing = await prisma.listing.update({ where: { id: req.params.id }, data: { verified } });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Listing not found' });
    throw err;
  }

  logAdminAction(req, { action: verified ? 'Listing verified' : 'Listing verification removed', targetType: 'listing', targetId: listing.id });
  res.json({ success: true, data: listing, message: verified ? 'Listing verified' : 'Verification removed' });
}));

router.put('/listings/:id/feature', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { featured } = req.body;

  let listing;
  try {
    listing = await prisma.listing.update({ where: { id: req.params.id }, data: { featured } });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Listing not found' });
    throw err;
  }

  logAdminAction(req, { action: featured ? 'Listing featured' : 'Listing feature removed', targetType: 'listing', targetId: listing.id });
  res.json({ success: true, data: listing, message: featured ? 'Listing featured' : 'Feature removed' });
}));

router.delete('/listings/:id', requireAdminRole(), asyncHandler(async (req, res) => {
  let listing;
  try {
    listing = await prisma.listing.delete({ where: { id: req.params.id } });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Listing not found' });
    throw err;
  }

  logAdminAction(req, { action: 'Listing deleted', targetType: 'listing', targetId: listing.id, details: { title: listing.title } });
  res.json({ success: true, message: 'Listing deleted successfully' });
}));

// ==================== VERIFICATION MANAGEMENT ====================
router.get('/verifications', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, type, status } = req.query;
  let where = {};
  if (type === 'identity') where.identityStatus = status || 'pending';
  else if (type === 'biometric') where.biometricStatus = status || 'pending';
  else where.OR = [{ identityStatus: 'pending' }, { biometricStatus: 'pending' }];

  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, skip: (page - 1) * limit, take: Number(limit), orderBy: { createdAt: 'desc' } }),
    prisma.user.count({ where })
  ]);

  res.json({
    success: true,
    data: users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      verification: userService.serializeUser(u).verification,
      createdAt: u.createdAt
    })),
    pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) }
  });
}));

router.put('/verifications/:userId/approve', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { type } = req.body;
  const user = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const data = {};
  if (type === 'identity') { data.identityVerified = true; data.identityStatus = 'approved'; data.identityVerifiedAt = new Date(); }
  else if (type === 'biometric') { data.biometricVerified = true; data.biometricStatus = 'approved'; data.biometricVerifiedAt = new Date(); }

  const updated = await prisma.user.update({ where: { id: user.id }, data });
  logAdminAction(req, { action: `${type} verification approved`, targetType: 'verification', targetId: user.id, details: { type } });
  res.json({ success: true, data: userService.serializeUser(updated), message: `${type} verification approved` });
}));

router.put('/verifications/:userId/reject', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { type, reason } = req.body;
  const user = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const data = {};
  if (type === 'identity') { data.identityVerified = false; data.identityStatus = 'rejected'; data.identityRejectionReason = reason; }
  else if (type === 'biometric') { data.biometricVerified = false; data.biometricStatus = 'rejected'; data.biometricRejectionReason = reason; }

  const updated = await prisma.user.update({ where: { id: user.id }, data });
  logAdminAction(req, { action: `${type} verification rejected`, targetType: 'verification', targetId: user.id, details: { type, reason } });
  res.json({ success: true, data: userService.serializeUser(updated), message: `${type} verification rejected` });
}));

// ==================== BOOKING MANAGEMENT ====================
router.get('/bookings', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, status } = req.query;
  const where = {};
  if (status) where.status = status;

  const [bookings, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        listing: { select: { title: true } },
        renter: { select: { fullName: true, email: true } },
        owner: { select: { fullName: true, email: true } }
      },
      skip: (page - 1) * limit,
      take: Number(limit),
      orderBy: { createdAt: 'desc' }
    }),
    prisma.booking.count({ where })
  ]);

  res.json({ success: true, data: bookings, pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) } });
}));

// ==================== PAYOUT OVERSIGHT ====================
// See docs/redesign/11-admin-panel.md — admin visibility into
// pending/processing/failed payouts now that a real Payout model exists.
router.get('/payouts', requireAdminRole('finance'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, status } = req.query;
  const where = {};
  if (status) where.status = status;

  const [payouts, total, totalsRaw] = await Promise.all([
    prisma.payout.findMany({
      where,
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        processedBy: { select: { id: true, fullName: true } }
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: Number(limit)
    }),
    prisma.payout.count({ where }),
    prisma.payout.groupBy({ by: ['status'], _sum: { amount: true }, _count: { _all: true } })
  ]);

  res.json({
    success: true,
    data: payouts,
    totals: totalsRaw.map((r) => ({ _id: r.status, amount: r._sum.amount || 0, count: r._count._all })),
    pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) }
  });
}));

// Mark a manual-rail payout (bank_transfer/jazzcash/easypaisa) as paid once
// the admin has actually sent the money outside the platform, or as failed
// if it couldn't be completed — these rails have no gateway integration to
// do this automatically (see docs/redesign/08-earnings.md).
router.put('/payouts/:id/mark-paid', requireAdminRole('finance'), asyncHandler(async (req, res) => {
  const payout = await prisma.payout.findUnique({ where: { id: req.params.id } });
  if (!payout) return res.status(404).json({ success: false, message: 'Payout not found' });
  if (payout.method === 'stripe') {
    return res.status(400).json({ success: false, message: 'Stripe payouts are processed automatically' });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payout.update({
      where: { id: payout.id },
      data: { status: 'paid', processedById: req.user.id, processedAt: new Date() }
    });

    await tx.payment.updateMany({
      where: { payeeId: payout.userId, payoutId: payout.id },
      data: { payoutStatus: 'completed', payoutProcessedAt: new Date() }
    });

    return p;
  });

  logAdminAction(req, { action: 'Payout marked paid', targetType: 'payout', targetId: payout.id, details: { amount: payout.amount, method: payout.method } });
  res.json({ success: true, data: updated });
}));

router.put('/payouts/:id/mark-failed', requireAdminRole('finance'), asyncHandler(async (req, res) => {
  const { reason } = req.body;
  const payout = await prisma.payout.findUnique({ where: { id: req.params.id } });
  if (!payout) return res.status(404).json({ success: false, message: 'Payout not found' });

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payout.update({
      where: { id: payout.id },
      data: { status: 'failed', failureReason: reason || 'Marked failed by admin', processedById: req.user.id, processedAt: new Date() }
    });

    // Un-mark the underlying payments so they're available for a retry payout.
    await tx.payment.updateMany({
      where: { payeeId: payout.userId, payoutId: payout.id },
      data: { payoutStatus: 'pending', payoutId: null }
    });

    return p;
  });

  logAdminAction(req, { action: 'Payout marked failed', targetType: 'payout', targetId: payout.id, details: { amount: payout.amount, reason } });
  res.json({ success: true, data: updated });
}));

// ==================== REPORT / ABUSE QUEUE ====================
// Feeds from the block/report action in Messages — see
// docs/redesign/06-messages.md and 11-admin-panel.md.
router.get('/reports', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const reports = await prisma.userReport.findMany({
    include: {
      reportedUser: { select: { id: true, fullName: true, email: true } },
      reportedBy: { select: { id: true, fullName: true, email: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  res.json({
    success: true,
    data: reports.map((r) => ({
      id: r.id,
      reportedUser: r.reportedUser,
      reportedBy: r.reportedBy,
      reason: r.reason,
      description: r.description,
      conversationId: r.conversationId,
      createdAt: r.createdAt,
      dismissed: r.dismissed || false
    }))
  });
}));

router.put('/reports/:userId/:reportId/dismiss', requireAdminRole('support'), asyncHandler(async (req, res) => {
  const report = await prisma.userReport.findFirst({ where: { id: req.params.reportId, reportedUserId: req.params.userId } });
  if (!report) return res.status(404).json({ success: false, message: 'Report not found' });

  await prisma.userReport.update({ where: { id: report.id }, data: { dismissed: true } });

  logAdminAction(req, { action: 'Report dismissed', targetType: 'report', targetId: report.id, details: { reportedUser: req.params.userId, reason: report.reason } });
  res.json({ success: true, message: 'Report dismissed' });
}));

// ==================== AUDIT LOG ====================
// See docs/redesign/11-admin-panel.md — who approved/rejected/changed what,
// and when. Superadmin only, since it's an accountability tool over other
// admins' actions.
router.get('/audit-log', requireAdminRole(), asyncHandler(async (req, res) => {
  const { page = 1, limit = 50, admin, targetType } = req.query;
  const where = {};
  if (admin) where.adminId = admin;
  if (targetType) where.targetType = targetType;

  const [entries, total] = await Promise.all([
    prisma.adminAuditLog.findMany({
      where,
      include: { admin: { select: { id: true, fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: Number(limit)
    }),
    prisma.adminAuditLog.count({ where })
  ]);

  res.json({ success: true, data: entries, pagination: { page: Number(page), limit: Number(limit), total, totalPages: Math.ceil(total / limit) } });
}));

// ==================== ANALYTICS ====================
// Response shape here is a contract with AdminAnalytics.tsx — field names
// must match exactly what the dashboard destructures.
router.get('/analytics/revenue', requireAdminRole('finance'), asyncHandler(async (req, res) => {
  const period = parseInt(req.query.period) || 30;
  const startDate = new Date(Date.now() - period * 24 * 60 * 60 * 1000);
  const previousStartDate = new Date(Date.now() - period * 2 * 24 * 60 * 60 * 1000);

  // Platform revenue, not GMV — see note on the /dashboard route above. The
  // day-bucketed breakdown has no Prisma query-builder equivalent (GROUP BY
  // a formatted date), so it stays raw SQL — see migration plan.
  const [dailyRevenueRaw, currentAgg, previousAgg, totalBookings, avgBookingAgg, bookingsByStatus] = await Promise.all([
    prisma.$queryRaw`
      SELECT to_char(created_at, 'YYYY-MM-DD') AS date,
             SUM(amount_service_fee + amount_commission)::float8 AS revenue,
             COUNT(*)::int AS bookings
      FROM payments
      WHERE status = 'completed' AND created_at >= ${startDate}
      GROUP BY date
      ORDER BY date ASC
    `,
    prisma.payment.aggregate({ where: { status: 'completed', createdAt: { gte: startDate } }, _sum: { amountServiceFee: true, amountCommission: true } }),
    prisma.payment.aggregate({ where: { status: 'completed', createdAt: { gte: previousStartDate, lt: startDate } }, _sum: { amountServiceFee: true, amountCommission: true } }),
    prisma.booking.count({ where: { createdAt: { gte: startDate } } }),
    prisma.booking.aggregate({ where: { createdAt: { gte: startDate } }, _avg: { pricingTotalAmount: true } }),
    prisma.booking.groupBy({ by: ['status'], _count: { _all: true } })
  ]);

  const totalRevenue = Number(currentAgg._sum.amountServiceFee || 0) + Number(currentAgg._sum.amountCommission || 0);
  const previousRevenue = Number(previousAgg._sum.amountServiceFee || 0) + Number(previousAgg._sum.amountCommission || 0);
  const revenueGrowth = previousRevenue === 0 ? (totalRevenue > 0 ? 100 : 0) : Math.round(((totalRevenue - previousRevenue) / previousRevenue) * 100);

  res.json({
    success: true,
    data: {
      totalRevenue,
      revenueGrowth,
      totalBookings,
      avgBookingValue: Math.round(Number(avgBookingAgg._avg.pricingTotalAmount || 0)),
      dailyRevenue: dailyRevenueRaw.map((r) => ({ _id: r.date, revenue: Number(r.revenue), bookings: Number(r.bookings) })),
      bookingsByStatus: bookingsByStatus.map((r) => ({ _id: r.status, count: r._count._all }))
    }
  });
}));

router.get('/analytics/users', requireAdminRole('support', 'finance'), asyncHandler(async (req, res) => {
  const period = parseInt(req.query.period) || 30;
  const startDate = new Date(Date.now() - period * 24 * 60 * 60 * 1000);
  const previousStartDate = new Date(Date.now() - period * 2 * 24 * 60 * 60 * 1000);

  const [dailyRegistrationsRaw, newUsers, previousNewUsers, roleDistribution] = await Promise.all([
    prisma.$queryRaw`
      SELECT to_char(created_at, 'YYYY-MM-DD') AS date, COUNT(*)::int AS count
      FROM users
      WHERE created_at >= ${startDate}
      GROUP BY date
      ORDER BY date ASC
    `,
    prisma.user.count({ where: { createdAt: { gte: startDate } } }),
    prisma.user.count({ where: { createdAt: { gte: previousStartDate, lt: startDate } } }),
    prisma.user.groupBy({ by: ['role'], _count: { _all: true } })
  ]);

  const userGrowth = previousNewUsers === 0 ? (newUsers > 0 ? 100 : 0) : Math.round(((newUsers - previousNewUsers) / previousNewUsers) * 100);

  res.json({
    success: true,
    data: {
      newUsers,
      userGrowth,
      dailyRegistrations: dailyRegistrationsRaw.map((r) => ({ _id: r.date, count: Number(r.count) })),
      roleDistribution: roleDistribution.map((r) => ({ _id: r.role, count: r._count._all }))
    }
  });
}));

router.get('/analytics/listings', requireAdminRole('support', 'finance'), asyncHandler(async (req, res) => {
  const period = parseInt(req.query.period) || 30;
  const startDate = new Date(Date.now() - period * 24 * 60 * 60 * 1000);

  const [newListings, totalListings, categoryDistributionRaw] = await Promise.all([
    prisma.listing.count({ where: { createdAt: { gte: startDate } } }),
    prisma.listing.count({ where: { status: 'active' } }),
    prisma.listing.groupBy({ by: ['category'], _count: { _all: true } })
  ]);

  const categoryDistribution = categoryDistributionRaw
    .map((r) => ({ _id: r.category, count: r._count._all }))
    .sort((a, b) => b.count - a.count);

  res.json({ success: true, data: { newListings, totalListings, categoryDistribution } });
}));

// ==================== CATEGORY MANAGEMENT ====================
// Structural/site-wide, so kept superadmin-only rather than opened to
// 'support' — a bad category edit affects every listing on the platform.
router.get('/settings/categories', requireAdminRole('support', 'finance'), asyncHandler(async (req, res) => {
  const categories = await prisma.category.findMany({ orderBy: { order: 'asc' }, include: CATEGORY_INCLUDE });
  res.json({ success: true, data: categories.map(serializeCategory) });
}));

router.post('/settings/categories', requireAdminRole(), asyncHandler(async (req, res) => {
  const { id, subcategories, ...rest } = req.body;
  const category = await prisma.category.create({
    data: {
      id: crypto.randomUUID(),
      ...rest,
      code: id,
      subcategories: subcategories?.length
        ? {
          create: subcategories.map(({ id: subId, formFields, ...subRest }) => ({
            id: crypto.randomUUID(),
            ...subRest,
            code: subId,
            formFields: formFields?.length ? { create: formFields.map((f) => ({ id: crypto.randomUUID(), ...f })) } : undefined
          }))
        }
        : undefined
    },
    include: CATEGORY_INCLUDE
  });
  logAdminAction(req, { action: 'Category created', targetType: 'category', targetId: category.id, details: { name: category.name } });
  res.status(201).json({ success: true, data: serializeCategory(category) });
}));

router.put('/settings/categories/:id', requireAdminRole(), asyncHandler(async (req, res) => {
  const { id, subcategories, ...rest } = req.body;
  try {
    const category = await prisma.category.update({
      where: { code: req.params.id },
      data: { ...rest, code: id },
      include: CATEGORY_INCLUDE
    });
    logAdminAction(req, { action: 'Category updated', targetType: 'category', targetId: category.id, details: req.body });
    res.json({ success: true, data: serializeCategory(category) });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Category not found' });
    throw err;
  }
}));

router.delete('/settings/categories/:id', requireAdminRole(), asyncHandler(async (req, res) => {
  let category;
  try {
    category = await prisma.category.delete({ where: { code: req.params.id } });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ success: false, message: 'Category not found' });
    throw err;
  }
  logAdminAction(req, { action: 'Category deleted', targetType: 'category', targetId: category.id, details: { name: category?.name } });
  res.json({ success: true, message: 'Category deleted' });
}));

module.exports = router;
