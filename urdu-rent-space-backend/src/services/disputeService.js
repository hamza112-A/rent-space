const DISPUTE_LIST_INCLUDE = {
  complainant: { select: { id: true, fullName: true, email: true, phone: true, avatarUrl: true } },
  respondent: { select: { id: true, fullName: true, email: true, phone: true, avatarUrl: true } },
  booking: {
    select: {
      id: true, bookingId: true, startDate: true, endDate: true,
      pricingTotalAmount: true, pricingCurrency: true
    }
  },
  listing: { select: { id: true, title: true, images: { orderBy: { order: 'asc' } } } },
  assignedTo: { select: { id: true, fullName: true, email: true } }
};

const DISPUTE_DETAIL_INCLUDE = {
  ...DISPUTE_LIST_INCLUDE,
  resolvedBy: { select: { id: true, fullName: true } },
  evidence: true,
  respondentEvidence: true,
  messages: {
    include: { sender: { select: { id: true, fullName: true, avatarUrl: true } }, attachments: true },
    orderBy: { timestamp: 'asc' }
  },
  timeline: {
    include: { performedBy: { select: { id: true, fullName: true } } },
    orderBy: { timestamp: 'asc' }
  },
  internalNotes: {
    include: { createdBy: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: 'asc' }
  }
};

// Re-nests the flat Postgres row (plus its included child tables) back into
// the shape the old Mongo document had.
const serializeDispute = (d) => ({
  id: d.id,
  disputeId: d.disputeId,
  complainant: d.complainant,
  respondent: d.respondent,
  booking: d.booking,
  listing: d.listing,
  category: d.category,
  subject: d.subject,
  description: d.description,
  evidence: d.evidence,
  requestedAmount: d.requestedAmount,
  respondentResponse: {
    submitted: d.respondentResponseSubmitted,
    submittedAt: d.respondentResponseSubmittedAt,
    response: d.respondentResponseText,
    evidence: d.respondentEvidence
  },
  status: d.status,
  priority: d.priority,
  assignedTo: d.assignedTo,
  assignedAt: d.assignedAt,
  resolution: (d.resolutionDecision != null || d.resolvedAt != null) ? {
    decision: d.resolutionDecision,
    explanation: d.resolutionExplanation,
    action: d.resolutionAction,
    resolvedBy: d.resolvedBy,
    resolvedAt: d.resolvedAt
  } : undefined,
  closedAt: d.closedAt,
  closureReason: d.closureReason,
  awardedAmount: d.awardedAmount,
  requiresUrgentAttention: d.requiresUrgentAttention,
  messages: d.messages,
  timeline: d.timeline,
  internalNotes: d.internalNotes,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt
});

module.exports = {
  DISPUTE_LIST_INCLUDE,
  DISPUTE_DETAIL_INCLUDE,
  serializeDispute
};
