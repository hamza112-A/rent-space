const crypto = require('crypto');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const config = require('../config/env');
const stripe = require('stripe')(config.STRIPE_SECRET_KEY);
const { uploadToCloudinary } = require('../services/uploadService');
const { logAdminAction } = require('../utils/adminAudit');
const { DISPUTE_LIST_INCLUDE, DISPUTE_DETAIL_INCLUDE, serializeDispute } = require('../services/disputeService');

// @desc    Create a new dispute
// @route   POST /api/v1/disputes
// @access  Private
exports.createDispute = asyncHandler(async (req, res, next) => {
  const {
    respondentId,
    bookingId,
    listingId,
    category,
    subject,
    description,
    evidence,
    requestedAmount
  } = req.body;

  // Verify respondent exists
  const respondent = await prisma.user.findUnique({ where: { id: respondentId } });
  if (!respondent) {
    return next(new ErrorResponse('Respondent user not found', 404));
  }

  // Verify booking if provided
  if (bookingId) {
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) {
      return next(new ErrorResponse('Booking not found', 404));
    }

    // Verify user is part of the booking
    if (booking.renterId !== req.user.id && booking.ownerId !== req.user.id) {
      return next(new ErrorResponse('You are not authorized to dispute this booking', 403));
    }
  }

  // Verify listing if provided
  if (listingId) {
    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing) {
      return next(new ErrorResponse('Listing not found', 404));
    }
  }

  // Evidence uploaded as files at filing time (see docs/redesign/07-disputes.md
  // — evidence should be step 2 of filing, not an afterthought).
  const uploadedEvidence = [];
  if (req.files?.length) {
    for (const file of req.files) {
      try {
        const result = await uploadToCloudinary(file.buffer, { folder: 'dispute-evidence' });
        uploadedEvidence.push({ type: 'image', url: result.secure_url, description: file.originalname });
      } catch (err) {
        const base64 = file.buffer.toString('base64');
        uploadedEvidence.push({ type: 'image', url: `data:${file.mimetype};base64,${base64}`, description: file.originalname });
      }
    }
  }

  let parsedEvidence = evidence;
  if (typeof evidence === 'string') {
    try { parsedEvidence = JSON.parse(evidence); } catch { parsedEvidence = []; }
  }

  const allEvidence = [...(parsedEvidence || []), ...uploadedEvidence];

  const created = await prisma.dispute.create({
    data: {
      id: crypto.randomUUID(),
      disputeId: `PENDING-${crypto.randomUUID()}`, // placeholder, replaced below once `seq` is known; satisfies the unique constraint in the meantime
      complainantId: req.user.id,
      respondentId,
      bookingId: bookingId || null,
      listingId: listingId || null,
      category,
      subject,
      description,
      requestedAmount,
      evidence: {
        create: allEvidence.map((e) => ({
          id: crypto.randomUUID(),
          type: e.type || 'image',
          url: e.url,
          description: e.description
        }))
      },
      timeline: {
        create: [{ id: crypto.randomUUID(), action: 'Dispute created', performedById: req.user.id }]
      }
    }
  });

  // disputeId is derived from the DB-assigned `seq` (a real Postgres
  // sequence via autoincrement) instead of the old countDocuments()-based
  // scheme, which had a race condition under concurrent dispute creation —
  // see migration plan.
  const dispute = await prisma.dispute.update({
    where: { id: created.id },
    data: { disputeId: `DSP-${Date.now()}-${String(created.seq).padStart(5, '0')}` },
    include: DISPUTE_DETAIL_INCLUDE
  });

  // TODO: Notify super admins (prisma.user.findMany({ where: { isSuperAdmin: true } })) about new dispute

  res.status(201).json({
    success: true,
    data: serializeDispute(dispute)
  });
});

// @desc    Get all disputes for current user
// @route   GET /api/v1/disputes/my-disputes
// @access  Private
// NOTE: Regular users only see disputes they filed (as complainant).
//       Respondents should NOT see disputes filed against them - only super admin handles those.
//       Admins/SuperAdmins can see all disputes via /admin/all endpoint.
exports.getMyDisputes = asyncHandler(async (req, res) => {
  const { status, category } = req.query;

  // Regular users only see disputes they filed (as complainant)
  // Disputes filed against them go to super admin, not to them directly
  const where = { complainantId: req.user.id };

  if (status) where.status = status;
  if (category) where.category = category;

  const disputes = await prisma.dispute.findMany({
    where,
    include: DISPUTE_LIST_INCLUDE,
    orderBy: { createdAt: 'desc' }
  });

  res.json({
    success: true,
    count: disputes.length,
    data: disputes.map(serializeDispute)
  });
});

// @desc    Get single dispute details
// @route   GET /api/v1/disputes/:id
// @access  Private (Only complainant, respondent, or admin)
exports.getDispute = asyncHandler(async (req, res, next) => {
  const dispute = await prisma.dispute.findUnique({
    where: { id: req.params.id },
    include: DISPUTE_DETAIL_INCLUDE
  });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  // PRIVACY CHECK: Only allow access to complainant or admin
  // Respondents should NOT see disputes filed against them - super admin handles those
  if (dispute.complainantId !== req.user.id && !req.user.isSuperAdmin && !req.user.isAdmin) {
    return next(new ErrorResponse('Not authorized to view this dispute', 403));
  }

  res.json({
    success: true,
    data: serializeDispute(dispute)
  });
});

// @desc    Add message to dispute
// @route   POST /api/v1/disputes/:id/messages
// @access  Private
exports.addDisputeMessage = asyncHandler(async (req, res, next) => {
  const { content, attachments } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  // Determine sender role - only complainant and admin can message
  // Respondents should not have access to disputes filed against them
  let senderRole;
  if (dispute.complainantId === req.user.id) {
    senderRole = 'complainant';
  } else if (req.user.isSuperAdmin || req.user.isAdmin) {
    senderRole = 'admin';
  } else {
    return next(new ErrorResponse('Not authorized to message in this dispute', 403));
  }

  await prisma.$transaction([
    prisma.disputeMessage.create({
      data: {
        id: crypto.randomUUID(),
        disputeId: dispute.id,
        senderId: req.user.id,
        senderRole,
        content,
        attachments: {
          create: (attachments || []).map((a) => ({ id: crypto.randomUUID(), type: a.type, url: a.url }))
        }
      }
    }),
    prisma.disputeTimelineEntry.create({
      data: {
        id: crypto.randomUUID(),
        disputeId: dispute.id,
        action: `${senderRole.charAt(0).toUpperCase() + senderRole.slice(1)} added a message`,
        performedById: req.user.id
      }
    })
  ]);

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  // TODO: Send notification to other party

  res.json({
    success: true,
    data: serializeDispute(updated)
  });
});

// @desc    Submit respondent response
// @route   POST /api/v1/disputes/:id/respond
// @access  Private
exports.respondToDispute = asyncHandler(async (req, res, next) => {
  const { response, evidence } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  // Verify user is the respondent
  if (dispute.respondentId !== req.user.id) {
    return next(new ErrorResponse('Only the respondent can submit a response', 403));
  }

  if (dispute.respondentResponseSubmitted) {
    return next(new ErrorResponse('Response already submitted', 400));
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: dispute.id },
      data: {
        respondentResponseSubmitted: true,
        respondentResponseSubmittedAt: new Date(),
        respondentResponseText: response,
        status: 'under_review',
        respondentEvidence: {
          create: (evidence || []).map((e) => ({ id: crypto.randomUUID(), type: e.type, url: e.url, description: e.description }))
        }
      }
    }),
    prisma.disputeTimelineEntry.create({
      data: { id: crypto.randomUUID(), disputeId: dispute.id, action: 'Respondent submitted response', performedById: req.user.id }
    })
  ]);

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  res.json({
    success: true,
    data: serializeDispute(updated)
  });
});

// @desc    Get all disputes (Admin only)
// @route   GET /api/v1/disputes/admin/all
// @access  Private/Admin
exports.getAllDisputes = asyncHandler(async (req, res) => {
  const { status, priority, category, assignedTo } = req.query;
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const skip = (page - 1) * limit;

  const where = {};

  if (status) where.status = status;
  if (priority) where.priority = priority;
  if (category) where.category = category;
  if (assignedTo) where.assignedToId = assignedTo;

  const [total, disputes] = await Promise.all([
    prisma.dispute.count({ where }),
    prisma.dispute.findMany({
      where,
      include: DISPUTE_LIST_INCLUDE,
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      take: limit,
      skip
    })
  ]);

  res.json({
    success: true,
    count: disputes.length,
    total,
    page,
    pages: Math.ceil(total / limit),
    data: disputes.map(serializeDispute)
  });
});

// @desc    Assign dispute to admin
// @route   PUT /api/v1/disputes/:id/assign
// @access  Private/SuperAdmin
exports.assignDispute = asyncHandler(async (req, res, next) => {
  const { adminId } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  // Verify admin exists and is admin/superadmin
  const admin = await prisma.user.findUnique({ where: { id: adminId } });
  if (!admin || (!admin.isAdmin && !admin.isSuperAdmin)) {
    return next(new ErrorResponse('Invalid admin user', 400));
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: dispute.id },
      data: { assignedToId: adminId, assignedAt: new Date(), status: 'investigating' }
    }),
    prisma.disputeTimelineEntry.create({
      data: {
        id: crypto.randomUUID(),
        disputeId: dispute.id,
        action: `Dispute assigned to ${admin.fullName}`,
        performedById: req.user.id
      }
    })
  ]);

  logAdminAction(req, { action: `Dispute assigned to ${admin.fullName}`, targetType: 'dispute', targetId: dispute.id, details: { adminId } });

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  res.json({
    success: true,
    data: serializeDispute(updated)
  });
});

// @desc    Update dispute status
// @route   PUT /api/v1/disputes/:id/status
// @access  Private/Admin
exports.updateDisputeStatus = asyncHandler(async (req, res, next) => {
  const { status, priority, internalNote } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  const data = {};
  if (status) data.status = status;
  if (priority) data.priority = priority;

  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) {
      await tx.dispute.update({ where: { id: dispute.id }, data });
    }

    if (internalNote) {
      await tx.disputeInternalNote.create({
        data: { id: crypto.randomUUID(), disputeId: dispute.id, note: internalNote, createdById: req.user.id }
      });
    }

    await tx.disputeTimelineEntry.create({
      data: {
        id: crypto.randomUUID(),
        disputeId: dispute.id,
        action: `Status updated to ${status || dispute.status}`,
        performedById: req.user.id
      }
    });
  });

  logAdminAction(req, { action: `Dispute status updated to ${status || dispute.status}`, targetType: 'dispute', targetId: dispute.id, details: { status, priority, internalNote } });

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  res.json({
    success: true,
    data: serializeDispute(updated)
  });
});

// @desc    Resolve dispute
// @route   PUT /api/v1/disputes/:id/resolve
// @access  Private/SuperAdmin
exports.resolveDispute = asyncHandler(async (req, res, next) => {
  const { decision, explanation, action, awardedAmount } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  // Give a resolution with action=refund_issued an actual financial effect —
  // a decision that only changes a database field is not a resolution (see
  // docs/redesign/07-disputes.md). Only handles the Stripe rail, since that's
  // the only real payment gateway integrated today; manual-rail refunds
  // (JazzCash/Easypaisa/bank) still require admin follow-up outside the app.
  let refundResult = null;
  if (action === 'refund_issued' && awardedAmount > 0 && dispute.bookingId) {
    const payment = await prisma.payment.findFirst({
      where: { bookingId: dispute.bookingId, status: 'completed', method: 'stripe' },
      orderBy: { createdAt: 'desc' }
    });

    if (payment?.stripePaymentIntentId) {
      const refundableAmount = Math.min(awardedAmount, Number(payment.amountTotal) - Number(payment.refundAmount || 0));
      if (refundableAmount > 0) {
        try {
          const refund = await stripe.refunds.create({
            payment_intent: payment.stripePaymentIntentId,
            amount: Math.round(refundableAmount * 100),
            metadata: { disputeId: dispute.id }
          });

          const newRefundAmount = Number(payment.refundAmount || 0) + refundableAmount;
          await prisma.payment.update({
            where: { id: payment.id },
            data: {
              refundAmount: newRefundAmount,
              refundReason: `Dispute resolution: ${dispute.disputeId}`,
              refundStatus: 'completed',
              refundProcessedAt: new Date(),
              refundId: refund.id,
              status: newRefundAmount >= Number(payment.amountTotal) ? 'refunded' : 'partial_refund',
              refundedAt: new Date()
            }
          });

          refundResult = { refunded: true, amount: refundableAmount, refundId: refund.id };
        } catch (err) {
          refundResult = { refunded: false, error: err.message };
        }
      }
    } else {
      refundResult = { refunded: false, error: 'No Stripe payment found for this booking to refund' };
    }
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: dispute.id },
      data: {
        status: 'resolved',
        resolutionDecision: decision,
        resolutionExplanation: explanation,
        resolutionAction: action,
        resolvedById: req.user.id,
        resolvedAt: new Date(),
        ...(awardedAmount !== undefined ? { awardedAmount } : {})
      }
    }),
    prisma.disputeTimelineEntry.create({
      data: {
        id: crypto.randomUUID(),
        disputeId: dispute.id,
        action: 'Dispute resolved',
        performedById: req.user.id,
        notes: refundResult?.refunded ? `${decision} — PKR ${refundResult.amount} refunded` : decision
      }
    })
  ]);

  // TODO: Send notification to both parties

  logAdminAction(req, {
    action: `Dispute resolved: ${decision}`,
    targetType: 'dispute',
    targetId: dispute.id,
    details: { decision, action, awardedAmount, refund: refundResult }
  });

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  res.json({
    success: true,
    refund: refundResult,
    data: serializeDispute(updated)
  });
});

// @desc    Close dispute
// @route   PUT /api/v1/disputes/:id/close
// @access  Private/Admin
exports.closeDispute = asyncHandler(async (req, res, next) => {
  const { closureReason } = req.body;

  const dispute = await prisma.dispute.findUnique({ where: { id: req.params.id } });

  if (!dispute) {
    return next(new ErrorResponse('Dispute not found', 404));
  }

  await prisma.$transaction([
    prisma.dispute.update({
      where: { id: dispute.id },
      data: { status: 'closed', closedAt: new Date(), closureReason }
    }),
    prisma.disputeTimelineEntry.create({
      data: { id: crypto.randomUUID(), disputeId: dispute.id, action: 'Dispute closed', performedById: req.user.id, notes: closureReason }
    })
  ]);

  logAdminAction(req, { action: 'Dispute closed', targetType: 'dispute', targetId: dispute.id, details: { closureReason } });

  const updated = await prisma.dispute.findUnique({ where: { id: dispute.id }, include: DISPUTE_DETAIL_INCLUDE });

  res.json({
    success: true,
    data: serializeDispute(updated)
  });
});

// @desc    Get dispute statistics (Admin)
// @route   GET /api/v1/disputes/admin/statistics
// @access  Private/Admin
exports.getDisputeStatistics = asyncHandler(async (req, res) => {
  // The old $facet pipeline becomes several parallel queries — see migration plan.
  const [byStatus, byCategory, byPriority, totalAwardedAgg, resolvedDurations] = await Promise.all([
    prisma.dispute.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.dispute.groupBy({ by: ['category'], _count: { _all: true } }),
    prisma.dispute.groupBy({ by: ['priority'], _count: { _all: true } }),
    prisma.dispute.aggregate({ _sum: { awardedAmount: true } }),
    prisma.dispute.findMany({
      where: { status: 'resolved', resolvedAt: { not: null } },
      select: { createdAt: true, resolvedAt: true }
    })
  ]);

  const avgTime = resolvedDurations.length
    ? resolvedDurations.reduce((sum, d) => sum + (d.resolvedAt.getTime() - d.createdAt.getTime()), 0) / resolvedDurations.length
    : null;

  res.json({
    success: true,
    data: {
      byStatus: byStatus.map((r) => ({ _id: r.status, count: r._count._all })),
      byCategory: byCategory.map((r) => ({ _id: r.category, count: r._count._all })),
      byPriority: byPriority.map((r) => ({ _id: r.priority, count: r._count._all })),
      totalAwarded: [{ _id: null, total: Number(totalAwardedAgg._sum.awardedAmount || 0) }],
      avgResolutionTime: [{ _id: null, avgTime }]
    }
  });
});
