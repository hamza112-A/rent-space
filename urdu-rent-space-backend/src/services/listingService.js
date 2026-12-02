const slugify = require('slugify');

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

// Fills in any pricing tier the owner left blank by deriving it from
// whichever tier they did set (daily > hourly > weekly > monthly priority) —
// ported from the Mongoose pre-save hook, which no longer runs here, so the
// route layer must call this explicitly before create/update.
const derivePricingTiers = (pricing) => {
  const { hourly, daily, weekly, monthly } = pricing;
  const dailyEquivalent = daily || (hourly ? hourly * 24 : 0) || (weekly ? weekly / 7 : 0) || (monthly ? monthly / 30 : 0);
  const result = { ...pricing };
  if (dailyEquivalent > 0) {
    if (result.daily == null) result.daily = Math.round(dailyEquivalent);
    if (result.hourly == null) result.hourly = Math.round(dailyEquivalent / 24);
    if (result.weekly == null) result.weekly = Math.round(dailyEquivalent * 7);
    if (result.monthly == null) result.monthly = Math.round(dailyEquivalent * 30);
  }
  return result;
};

const generateSlug = (title, idSeed) => `${slugify(title, { lower: true, strict: true })}-${idSeed.slice(-6)}`;

// Maps the nested request-body shape (pricing/location/availability/
// policies/safetyGuidelines/disclaimers/seo) the frontend already sends
// onto the flat Postgres columns. Only sets a flattened column when its
// parent nested key was present in `body` — a partial `pricing: {daily}`
// patches just that column instead of Mongoose's old full-subdocument
// replace, which is the more intuitive and less bug-prone behavior anyway.
const buildListingData = (body) => {
  const data = {};

  const direct = ['title', 'titleUrdu', 'description', 'descriptionUrdu', 'category', 'subcategory',
    'status', 'moderationNotes', 'rejectionReason', 'suspensionReason', 'expiresAt', 'ownerPlan',
    'featured', 'featuredUntil', 'promoted', 'promotedUntil', 'verified', 'verifiedAt',
    'verificationBadges', 'features', 'specifications', 'publishedAt'];
  direct.forEach((key) => { if (body[key] !== undefined) data[key] = body[key]; });

  if (body.pricing) {
    const pricing = body.pricing.hourly || body.pricing.daily || body.pricing.weekly || body.pricing.monthly
      ? derivePricingTiers(body.pricing)
      : body.pricing;
    if (pricing.hourly !== undefined) data.pricingHourly = pricing.hourly;
    if (pricing.daily !== undefined) data.pricingDaily = pricing.daily;
    if (pricing.weekly !== undefined) data.pricingWeekly = pricing.weekly;
    if (pricing.monthly !== undefined) data.pricingMonthly = pricing.monthly;
    if (pricing.currency !== undefined) data.pricingCurrency = pricing.currency;
  }

  if (body.location) {
    const { address, area, city, coordinates, zipCode } = body.location;
    if (address !== undefined) data.locationAddress = address;
    if (area !== undefined) data.locationArea = area;
    if (city !== undefined) data.locationCity = city;
    if (coordinates !== undefined) {
      data.locationLng = coordinates?.[0];
      data.locationLat = coordinates?.[1];
    }
    if (zipCode !== undefined) data.locationZip = zipCode;
  }

  if (body.availability) {
    const a = body.availability;
    if (a.instantBook !== undefined) data.availabilityInstantBook = a.instantBook;
    if (a.minRentalDuration !== undefined) data.availabilityMinRentalDuration = a.minRentalDuration;
    if (a.maxRentalDuration !== undefined) data.availabilityMaxRentalDuration = a.maxRentalDuration;
    if (a.availableFrom !== undefined) data.availabilityFrom = a.availableFrom;
    if (a.availableTo !== undefined) data.availabilityTo = a.availableTo;
    if (a.blockedDates !== undefined) data.availabilityBlockedDates = a.blockedDates;
  }

  if (body.policies) {
    const p = body.policies;
    if (p.cancellation !== undefined) data.policyCancellation = p.cancellation;
    if (p.deposit?.amount !== undefined) data.policyDepositAmount = p.deposit.amount;
    if (p.deposit?.required !== undefined) data.policyDepositRequired = p.deposit.required;
    if (p.rules !== undefined) data.policyRules = p.rules;
  }

  if (body.safetyGuidelines) {
    const s = body.safetyGuidelines;
    if (s.general !== undefined) data.safetyGeneral = s.general;
    if (s.emergencyContact?.phone !== undefined) data.safetyEmergencyPhone = s.emergencyContact.phone;
    if (s.emergencyContact?.email !== undefined) data.safetyEmergencyEmail = s.emergencyContact.email;
    if (s.emergencyContact?.available24x7 !== undefined) data.safetyEmergencyAvailable24x7 = s.emergencyContact.available24x7;
  }

  if (body.disclaimers) {
    const d = body.disclaimers;
    if (d.damage?.enabled !== undefined) data.disclaimerDamageEnabled = d.damage.enabled;
    if (d.damage?.text !== undefined) data.disclaimerDamageText = d.damage.text;
    if (d.damage?.maxLiability !== undefined) data.disclaimerDamageMaxLiability = d.damage.maxLiability;
    if (d.damage?.insuranceRequired !== undefined) data.disclaimerDamageInsuranceRequired = d.damage.insuranceRequired;
    if (d.lostItems?.enabled !== undefined) data.disclaimerLostItemsEnabled = d.lostItems.enabled;
    if (d.lostItems?.text !== undefined) data.disclaimerLostItemsText = d.lostItems.text;
    if (d.lostItems?.replacementValue !== undefined) data.disclaimerLostItemsReplacementValue = d.lostItems.replacementValue;
    if (d.lostItems?.reportingTimeframe !== undefined) data.disclaimerLostItemsReportingTimeframe = d.lostItems.reportingTimeframe;
    if (d.liability?.enabled !== undefined) data.disclaimerLiabilityEnabled = d.liability.enabled;
    if (d.liability?.text !== undefined) data.disclaimerLiabilityText = d.liability.text;
    if (d.termsAccepted?.required !== undefined) data.disclaimerTermsAcceptedRequired = d.termsAccepted.required;
    if (d.termsAccepted?.lastUpdated !== undefined) data.disclaimerTermsLastUpdated = d.termsAccepted.lastUpdated;
  }

  if (body.seo) {
    if (body.seo.metaTitle !== undefined) data.seoMetaTitle = body.seo.metaTitle;
    if (body.seo.metaDescription !== undefined) data.seoMetaDescription = body.seo.metaDescription;
    if (body.seo.keywords !== undefined) data.seoKeywords = body.seo.keywords;
  }

  // Owner/creator links and lastModified are always set explicitly by the
  // route handler (resolveEffectiveOwner, timestamps), not taken from body.
  ['owner', 'createdBy'].forEach((k) => delete data[k]);

  return data;
};

module.exports = {
  LISTING_DETAIL_INCLUDE,
  LISTING_CARD_INCLUDE,
  serializeListing,
  minPrice,
  pricePerDay,
  isAvailable,
  derivePricingTiers,
  generateSlug,
  buildListingData
};
