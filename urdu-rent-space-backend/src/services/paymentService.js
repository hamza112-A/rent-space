const { generateTransactionId } = require('../utils/otpGenerator');

// The owner is owed the subtotal minus the platform's tiered commission —
// amount.total also includes the borrower's service fee, which the owner
// never sees. Ported from the Mongoose `ownerEarnings` virtual.
const ownerEarnings = (payment) => Number(payment.amountSubtotal) - Number(payment.amountCommission);

const PAYMENT_LIST_INCLUDE = {
  booking: { select: { id: true, startDate: true, endDate: true } },
  listing: { select: { id: true, title: true } }
};

const PAYMENT_DETAIL_INCLUDE = {
  booking: true,
  listing: { select: { id: true, title: true, images: { orderBy: { order: 'asc' } } } },
  payer: { select: { id: true, fullName: true, email: true } },
  payee: { select: { id: true, fullName: true, email: true } }
};

const serializePayment = (p) => ({
  id: p.id,
  transactionId: p.transactionId,
  stripePaymentIntentId: p.stripePaymentIntentId,
  booking: p.booking ?? p.bookingId,
  payer: p.payer ?? p.payerId,
  payee: p.payee ?? p.payeeId,
  listing: p.listing ?? p.listingId,
  amount: {
    subtotal: p.amountSubtotal,
    serviceFee: p.amountServiceFee,
    commission: p.amountCommission,
    taxes: p.amountTaxes,
    deposit: p.amountDeposit,
    discount: p.amountDiscount,
    total: p.amountTotal,
    currency: p.amountCurrency
  },
  method: p.method,
  gateway: {
    provider: p.gatewayProvider,
    transactionId: p.gatewayTransactionId,
    reference: p.gatewayReference,
    response: p.gatewayResponse
  },
  status: p.status,
  refund: {
    amount: p.refundAmount,
    reason: p.refundReason,
    status: p.refundStatus,
    processedAt: p.refundProcessedAt,
    refundId: p.refundId
  },
  payout: {
    amount: p.payoutAmount,
    status: p.payoutStatus,
    method: p.payoutMethod,
    processedAt: p.payoutProcessedAt,
    payoutId: p.payoutId
  },
  initiatedAt: p.initiatedAt,
  completedAt: p.completedAt,
  failedAt: p.failedAt,
  refundedAt: p.refundedAt,
  description: p.description,
  metadata: { userAgent: p.metadataUserAgent, ipAddress: p.metadataIpAddress, deviceInfo: p.metadataDeviceInfo },
  riskScore: p.riskScore,
  fraudFlags: p.fraudFlags,
  adminNotes: p.adminNotes,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt
});

const serializePaymentMethod = (m) => ({
  id: m.id,
  type: m.type,
  details: {
    mobileNumber: m.mobileNumber,
    accountTitle: m.accountTitle,
    cardNumber: m.cardNumberMasked,
    cardName: m.cardName,
    expiryMonth: m.expiryMonth,
    expiryYear: m.expiryYear,
    cardBrand: m.cardBrand,
    bankName: m.bankName,
    accountNumber: m.accountNumberMasked,
    branchCode: m.branchCode
  },
  isDefault: m.isDefault,
  createdAt: m.createdAt
});

module.exports = {
  generateTransactionId,
  ownerEarnings,
  PAYMENT_LIST_INCLUDE,
  PAYMENT_DETAIL_INCLUDE,
  serializePayment,
  serializePaymentMethod
};
