// Shared Listing query/serialization helpers — used by listingRoutes.js,
// storefrontRoutes.js, and anywhere else that needs a full listing document
// shaped like the old Mongo one (pricing/location/availability/policies/
// safetyGuidelines/disclaimers/stats/rating/seo nested back onto a flat row).

// Include this whenever the caller needs the full "detail page" shape;
// card/list views can pass a narrower include (just images, say).
const LISTING_DETAIL_INCLUDE = {
  images: { orderBy: { order: 'asc' } },
  videos: true,
  timeSlots: true,
  additionalFees: true,
  categorySpecificSafety: true,
  owner: { select: { id: true, fullName: true, avatarUrl: true, avatarPublicId: true, phone: true } }
};

const LISTING_CARD_INCLUDE = {
  images: { orderBy: { order: 'asc' } }
};

const minPrice = (listing) => {
  const prices = [listing.pricingHourly, listing.pricingDaily, listing.pricingWeekly, listing.pricingMonthly]
    .map((p) => (p != null ? Number(p) : null))
    .filter((p) => p && p > 0);
  return prices.length ? Math.min(...prices) : 0;
};

const pricePerDay = (listing) => {
  if (listing.pricingDaily != null) return Number(listing.pricingDaily);
  if (listing.pricingHourly != null) return Number(listing.pricingHourly) * 24;
  if (listing.pricingWeekly != null) return Number(listing.pricingWeekly) / 7;
  if (listing.pricingMonthly != null) return Number(listing.pricingMonthly) / 30;
  return 0;
};

const isAvailable = (listing) => {
  if (listing.status !== 'active') return false;
  if (listing.availabilityTo && listing.availabilityTo < new Date()) return false;
  return true;
};

const serializeListing = (listing) => ({
  id: listing.id,
  title: listing.title,
  titleUrdu: listing.titleUrdu,
  slug: listing.slug,
  description: listing.description,
  descriptionUrdu: listing.descriptionUrdu,
  owner: listing.owner ?? listing.ownerId,
  createdBy: listing.createdById,
  category: listing.category,
  subcategory: listing.subcategory,
  pricing: {
    hourly: listing.pricingHourly,
    daily: listing.pricingDaily,
    weekly: listing.pricingWeekly,
    monthly: listing.pricingMonthly,
    currency: listing.pricingCurrency
  },
  location: {
    address: listing.locationAddress,
    area: listing.locationArea,
    city: listing.locationCity,
    coordinates: listing.locationLng != null && listing.locationLat != null ? [listing.locationLng, listing.locationLat] : undefined,
    zipCode: listing.locationZip
  },
  features: listing.features,
  specifications: listing.specifications,
  availability: {
    instantBook: listing.availabilityInstantBook,
    minRentalDuration: listing.availabilityMinRentalDuration,
    maxRentalDuration: listing.availabilityMaxRentalDuration,
    availableFrom: listing.availabilityFrom,
    availableTo: listing.availabilityTo,
    blockedDates: listing.availabilityBlockedDates,
    timeSlots: listing.timeSlots
  },
  policies: {
    cancellation: listing.policyCancellation,
    deposit: { amount: listing.policyDepositAmount, required: listing.policyDepositRequired },
    rules: listing.policyRules,
    additionalFees: listing.additionalFees
  },
  safetyGuidelines: {
    categorySpecific: listing.categorySpecificSafety,
    general: listing.safetyGeneral,
    emergencyContact: {
      phone: listing.safetyEmergencyPhone,
      email: listing.safetyEmergencyEmail,
      available24x7: listing.safetyEmergencyAvailable24x7
    }
  },
  disclaimers: {
    damage: {
      enabled: listing.disclaimerDamageEnabled,
      text: listing.disclaimerDamageText,
      maxLiability: listing.disclaimerDamageMaxLiability,
      insuranceRequired: listing.disclaimerDamageInsuranceRequired
    },
    lostItems: {
      enabled: listing.disclaimerLostItemsEnabled,
      text: listing.disclaimerLostItemsText,
      replacementValue: listing.disclaimerLostItemsReplacementValue,
      reportingTimeframe: listing.disclaimerLostItemsReportingTimeframe
    },
    liability: { enabled: listing.disclaimerLiabilityEnabled, text: listing.disclaimerLiabilityText },
    termsAccepted: { required: listing.disclaimerTermsAcceptedRequired, lastUpdated: listing.disclaimerTermsLastUpdated }
  },
  status: listing.status,
  moderationNotes: listing.moderationNotes,
  rejectionReason: listing.rejectionReason,
  suspensionReason: listing.suspensionReason,
  expiresAt: listing.expiresAt,
  ownerPlan: listing.ownerPlan,
  stats: {
    views: listing.statsViews,
    favorites: listing.statsFavorites,
    inquiries: listing.statsInquiries,
    bookings: listing.statsBookings,
    completedBookings: listing.statsCompletedBookings,
    totalEarnings: listing.statsTotalEarnings
  },
  rating: { average: listing.ratingAverage, count: listing.ratingCount },
  seo: { metaTitle: listing.seoMetaTitle, metaDescription: listing.seoMetaDescription, keywords: listing.seoKeywords },
  featured: listing.featured,
  featuredUntil: listing.featuredUntil,
  promoted: listing.promoted,
  promotedUntil: listing.promotedUntil,
  verified: listing.verified,
  verifiedAt: listing.verifiedAt,
  verificationBadges: listing.verificationBadges,
  publishedAt: listing.publishedAt,
  lastModified: listing.lastModified,
  createdAt: listing.createdAt,
  updatedAt: listing.updatedAt,
  images: listing.images,
  videos: listing.videos,
  minPrice: minPrice(listing),
  pricePerDay: pricePerDay(listing),
  isAvailable: isAvailable(listing),
  imageCount: listing.images ? listing.images.length : 0
});

module.exports = {
  LISTING_DETAIL_INCLUDE,
  LISTING_CARD_INCLUDE,
  serializeListing,
  minPrice,
  pricePerDay,
  isAvailable
};
