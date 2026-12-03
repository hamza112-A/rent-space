// BK-<timestamp36>-<random5>, uppercased — ported as-is from the old
// Mongoose pre-save hook (already race-free; no change needed).
const generateBookingId = () => {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substr(2, 5);
  return `BK-${timestamp}-${random}`.toUpperCase();
};

// Ported from the Mongoose pre-save hook that defaulted check-in to 3pm on
// startDate and check-out to 11am on endDate.
const defaultCheckTimes = (start, end) => {
  const checkInScheduledAt = new Date(start);
  checkInScheduledAt.setHours(15, 0, 0, 0);
  const checkOutScheduledAt = new Date(end);
  checkOutScheduledAt.setHours(11, 0, 0, 0);
  return { checkInScheduledAt, checkOutScheduledAt };
};

const BOOKING_LISTING_SELECT = {
  id: true,
  title: true,
  pricingHourly: true,
  pricingDaily: true,
  pricingWeekly: true,
  pricingMonthly: true,
  pricingCurrency: true,
  locationAddress: true,
  locationArea: true,
  locationCity: true,
  policyCancellation: true,
  policyDepositAmount: true,
  policyDepositRequired: true,
  policyRules: true,
  images: { orderBy: { order: 'asc' } }
};

const BOOKING_PARTY_SELECT = { id: true, fullName: true, avatarUrl: true, phone: true, email: true };

const BOOKING_LIST_INCLUDE = {
  listing: { select: BOOKING_LISTING_SELECT },
  renter: { select: BOOKING_PARTY_SELECT },
  owner: { select: BOOKING_PARTY_SELECT }
};

const BOOKING_DETAIL_INCLUDE = {
  ...BOOKING_LIST_INCLUDE,
  extensions: true,
  checkInPhotos: true,
  checkOutPhotos: true,
  damagePhotos: true,
  specialRequests: true
};

const serializeBooking = (b) => ({
  id: b.id,
  bookingId: b.bookingId,
  listing: b.listing,
  renter: b.renter,
  owner: b.owner,
  startDate: b.startDate,
  endDate: b.endDate,
  duration: { value: b.durationValue, unit: b.durationUnit },
  pricing: {
    priceType: b.pricingPriceType,
    unitPrice: b.pricingUnitPrice,
    subtotal: b.pricingSubtotal,
    serviceFee: b.pricingServiceFee,
    commissionRate: b.pricingCommissionRate,
    commission: b.pricingCommission,
    deposit: b.pricingDeposit,
    totalAmount: b.pricingTotalAmount,
    currency: b.pricingCurrency
  },
  guestCount: b.guestCount,
  guestDetails: { adults: b.guestAdults, children: b.guestChildren, infants: b.guestInfants },
  status: b.status,
  paymentStatus: b.paymentStatus,
  message: b.message,
  ownerResponse: (b.ownerResponseMessage != null || b.ownerResponseAt != null)
    ? { message: b.ownerResponseMessage, respondedAt: b.ownerResponseAt }
    : undefined,
  cancellation: (b.cancelledBy || b.cancelledAt) ? {
    cancelledBy: b.cancelledBy,
    cancelledAt: b.cancelledAt,
    reason: b.cancellationReason,
    refundAmount: b.refundAmount,
    refundStatus: b.refundStatus,
    cancellationFee: b.cancellationFee
  } : undefined,
  extensions: b.extensions,
  checkIn: {
    scheduledTime: b.checkInScheduledAt,
    actualTime: b.checkInActualAt,
    confirmedBy: b.checkInConfirmedById,
    notes: b.checkInNotes,
    photos: b.checkInPhotos
  },
  checkOut: {
    scheduledTime: b.checkOutScheduledAt,
    actualTime: b.checkOutActualAt,
    confirmedBy: b.checkOutConfirmedById,
    notes: b.checkOutNotes,
    photos: b.checkOutPhotos,
    damageReport: {
      hasDamage: b.damageReportHasDamage,
      description: b.damageReportDescription,
      photos: b.damagePhotos,
      estimatedCost: b.damageReportEstimatedCost
    }
  },
  specialRequests: b.specialRequests,
  ownerInstructions: b.ownerInstructions,
  renterNotes: b.renterNotes,
  termsAcceptance: {
    accepted: b.termsAccepted,
    acceptedAt: b.termsAcceptedAt,
    ipAddress: b.termsAcceptedIp,
    userAgent: b.termsAcceptedUserAgent,
    disclaimersVersion: b.termsDisclaimersVersion
  },
  requestedAt: b.requestedAt,
  approvedAt: b.approvedAt,
  rejectedAt: b.rejectedAt,
  completedAt: b.completedAt,
  metadata: {
    source: b.metadataSource,
    userAgent: b.metadataUserAgent,
    ipAddress: b.metadataIpAddress,
    referrer: b.metadataReferrer
  },
  adminNotes: b.adminNotes,
  flagged: b.flagged,
  flagReason: b.flagReason,
  createdAt: b.createdAt,
  updatedAt: b.updatedAt
});

// Ported from the Mongoose `refundEligible` virtual. Takes the booking's
// status/paymentStatus/startDate as they will be *after* the pending update
// (the caller sets the new status first, same as the old pre-save virtual
// being read after `booking.status = status` in the route).
const refundEligible = (booking) => {
  if (booking.status !== 'cancelled') return { eligible: false, percentage: 0 };
  if (booking.paymentStatus !== 'paid') return { eligible: false, percentage: 0 };

  const hoursUntilStart = (new Date(booking.startDate).getTime() - Date.now()) / (1000 * 60 * 60);
  if (hoursUntilStart >= 48) return { eligible: true, percentage: 100 };
  if (hoursUntilStart >= 24) return { eligible: true, percentage: 50 };
  return { eligible: false, percentage: 0 };
};

module.exports = {
  generateBookingId,
  defaultCheckTimes,
  BOOKING_LIST_INCLUDE,
  BOOKING_DETAIL_INCLUDE,
  serializeBooking,
  refundEligible
};
