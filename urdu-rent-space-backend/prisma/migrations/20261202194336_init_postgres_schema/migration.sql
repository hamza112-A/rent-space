-- CreateEnum
CREATE TYPE "City" AS ENUM ('karachi', 'lahore', 'islamabad', 'rawalpindi', 'faisalabad', 'multan', 'peshawar', 'quetta', 'other');

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('PKR', 'USD');

-- CreateEnum
CREATE TYPE "SubscriptionPlan" AS ENUM ('free', 'plus', 'pro', 'business');

-- CreateEnum
CREATE TYPE "OwnerBorrower" AS ENUM ('owner', 'borrower');

-- CreateEnum
CREATE TYPE "VerificationReviewStatus" AS ENUM ('pending', 'approved', 'rejected', 'not_submitted');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('owner', 'borrower', 'both');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('individual', 'business');

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('none', 'support', 'finance', 'superadmin');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('male', 'female', 'other', 'prefer_not_to_say');

-- CreateEnum
CREATE TYPE "UserLanguage" AS ENUM ('urdu', 'english', 'punjabi', 'sindhi', 'pashto', 'balochi', 'other');

-- CreateEnum
CREATE TYPE "IdentityDocType" AS ENUM ('cnic', 'passport', 'driving_license');

-- CreateEnum
CREATE TYPE "DocumentSide" AS ENUM ('front', 'back');

-- CreateEnum
CREATE TYPE "UserOrgRole" AS ENUM ('owner', 'admin', 'staff');

-- CreateEnum
CREATE TYPE "UserPaymentMethodType" AS ENUM ('jazzcash', 'easypaisa', 'card', 'bank');

-- CreateEnum
CREATE TYPE "UserPayoutMethodType" AS ENUM ('bank_transfer', 'jazzcash', 'easypaisa');

-- CreateEnum
CREATE TYPE "ResponseTimeBucket" AS ENUM ('within_hour', 'within_few_hours', 'within_day', 'few_days');

-- CreateEnum
CREATE TYPE "PreferredLanguage" AS ENUM ('en', 'ur');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'deactivated', 'suspended', 'banned', 'deleted');

-- CreateEnum
CREATE TYPE "OrgMemberRole" AS ENUM ('admin', 'staff');

-- CreateEnum
CREATE TYPE "FormFieldType" AS ENUM ('text', 'number', 'select', 'multiselect', 'checkbox', 'radio', 'textarea', 'date', 'file');

-- CreateEnum
CREATE TYPE "ListingCategory" AS ENUM ('property', 'vehicles', 'clothes', 'equipment', 'services', 'animals', 'boats', 'air');

-- CreateEnum
CREATE TYPE "CancellationPolicy" AS ENUM ('flexible', 'moderate', 'strict', 'non_refundable');

-- CreateEnum
CREATE TYPE "FeeType" AS ENUM ('fixed', 'percentage');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('draft', 'pending', 'active', 'inactive', 'suspended', 'rejected', 'expired');

-- CreateEnum
CREATE TYPE "DayOfWeek" AS ENUM ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday');

-- CreateEnum
CREATE TYPE "VerificationBadge" AS ENUM ('quality_checked', 'owner_verified', 'popular', 'new_listing');

-- CreateEnum
CREATE TYPE "DurationUnit" AS ENUM ('hours', 'days', 'weeks', 'months');

-- CreateEnum
CREATE TYPE "PriceType" AS ENUM ('hourly', 'daily', 'weekly', 'monthly');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'completed', 'in_progress', 'overdue');

-- CreateEnum
CREATE TYPE "BookingPaymentStatus" AS ENUM ('pending', 'partial', 'paid', 'refunded', 'failed');

-- CreateEnum
CREATE TYPE "CancelledBy" AS ENUM ('renter', 'owner', 'admin');

-- CreateEnum
CREATE TYPE "BookingRefundStatus" AS ENUM ('pending', 'processed', 'failed', 'not_applicable');

-- CreateEnum
CREATE TYPE "ExtensionStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "BookingSource" AS ENUM ('web', 'mobile', 'api');

-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('jazzcash', 'easypaisa', 'card', 'bank_transfer', 'wallet', 'stripe');

-- CreateEnum
CREATE TYPE "GatewayProvider" AS ENUM ('jazzcash', 'easypaisa', 'stripe', 'local_bank');

-- CreateEnum
CREATE TYPE "PaymentStatusEnum" AS ENUM ('pending', 'processing', 'completed', 'failed', 'cancelled', 'refunded', 'partial_refund');

-- CreateEnum
CREATE TYPE "PaymentRefundStatus" AS ENUM ('none', 'pending', 'processing', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "PaymentPayoutSubStatus" AS ENUM ('pending', 'processing', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('pending', 'processing', 'paid', 'failed');

-- CreateEnum
CREATE TYPE "PayoutChannel" AS ENUM ('stripe', 'bank_transfer', 'jazzcash', 'easypaisa');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('active', 'hidden', 'reported', 'deleted');

-- CreateEnum
CREATE TYPE "MessageAttachmentType" AS ENUM ('image');

-- CreateEnum
CREATE TYPE "DisputeCategory" AS ENUM ('payment_issue', 'property_condition', 'cancellation_dispute', 'damage_claim', 'refund_request', 'behavior_issue', 'safety_concern', 'fraudulent_activity', 'breach_of_terms', 'other');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('submitted', 'under_review', 'investigating', 'awaiting_response', 'resolved', 'closed', 'escalated');

-- CreateEnum
CREATE TYPE "DisputePriority" AS ENUM ('low', 'medium', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "DisputeResolutionAction" AS ENUM ('refund_issued', 'warning_given', 'account_suspended', 'booking_cancelled', 'compensation_provided', 'no_action', 'mediation_required', 'other');

-- CreateEnum
CREATE TYPE "DisputeSenderRole" AS ENUM ('complainant', 'respondent', 'admin', 'system');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('image', 'document', 'video', 'link');

-- CreateEnum
CREATE TYPE "AuditTargetType" AS ENUM ('user', 'listing', 'booking', 'verification', 'payout', 'dispute', 'report', 'category');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "avatar_public_id" TEXT,
    "avatar_url" TEXT,
    "bio" TEXT,
    "date_of_birth" TIMESTAMP(3),
    "gender" "Gender",
    "languages" "UserLanguage"[],
    "role" "UserRole" NOT NULL,
    "active_mode" "OwnerBorrower",
    "account_type" "AccountType" NOT NULL DEFAULT 'individual',
    "is_admin" BOOLEAN NOT NULL DEFAULT false,
    "is_super_admin" BOOLEAN NOT NULL DEFAULT false,
    "admin_role" "AdminRole" NOT NULL DEFAULT 'none',
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "email_verified_at" TIMESTAMP(3),
    "email_verification_token" TEXT,
    "email_verification_expires" TIMESTAMP(3),
    "email_verification_attempts" INTEGER NOT NULL DEFAULT 0,
    "email_verification_last_sent" TIMESTAMP(3),
    "phone_verified" BOOLEAN NOT NULL DEFAULT false,
    "phone_verified_at" TIMESTAMP(3),
    "phone_otp" TEXT,
    "phone_otp_expires" TIMESTAMP(3),
    "phone_verification_attempts" INTEGER NOT NULL DEFAULT 0,
    "phone_verification_last_sent" TIMESTAMP(3),
    "identity_verified" BOOLEAN NOT NULL DEFAULT false,
    "identity_verified_at" TIMESTAMP(3),
    "identity_status" "VerificationReviewStatus" NOT NULL DEFAULT 'not_submitted',
    "identity_document_type" "IdentityDocType",
    "identity_document_number" TEXT,
    "identity_rejection_reason" TEXT,
    "biometric_verified" BOOLEAN NOT NULL DEFAULT false,
    "biometric_verified_at" TIMESTAMP(3),
    "biometric_status" "VerificationReviewStatus" NOT NULL DEFAULT 'not_submitted',
    "biometric_selfie_public_id" TEXT,
    "biometric_selfie_url" TEXT,
    "biometric_liveness_public_id" TEXT,
    "biometric_liveness_url" TEXT,
    "biometric_rejection_reason" TEXT,
    "location_address" TEXT,
    "location_city" "City",
    "location_area" TEXT,
    "location_lng" DOUBLE PRECISION,
    "location_lat" DOUBLE PRECISION,
    "subscription_plan" "SubscriptionPlan" NOT NULL DEFAULT 'free',
    "subscription_status" TEXT NOT NULL DEFAULT 'active',
    "subscription_start_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subscription_end_date" TIMESTAMP(3),
    "subscription_auto_renew" BOOLEAN NOT NULL DEFAULT false,
    "subscription_payment_method" TEXT,
    "subscription_max_listings" INTEGER NOT NULL DEFAULT 3,
    "subscription_listing_duration_hrs" INTEGER NOT NULL DEFAULT 720,
    "subscription_commission_rate" DECIMAL(5,4) NOT NULL DEFAULT 0.10,
    "featured_credits_total" INTEGER NOT NULL DEFAULT 0,
    "featured_credits_used" INTEGER NOT NULL DEFAULT 0,
    "featured_credits_reset_at" TIMESTAMP(3),
    "feature_priority_support" BOOLEAN NOT NULL DEFAULT false,
    "feature_enhanced_visibility" BOOLEAN NOT NULL DEFAULT false,
    "feature_analytics" BOOLEAN NOT NULL DEFAULT false,
    "feature_featured_badge" BOOLEAN NOT NULL DEFAULT false,
    "feature_top_visibility" BOOLEAN NOT NULL DEFAULT false,
    "feature_storefront" BOOLEAN NOT NULL DEFAULT false,
    "feature_team_accounts" BOOLEAN NOT NULL DEFAULT false,
    "organization_id" UUID,
    "organization_role" "UserOrgRole",
    "storefront_enabled" BOOLEAN NOT NULL DEFAULT false,
    "storefront_slug" TEXT,
    "storefront_name" TEXT,
    "storefront_tagline" TEXT,
    "storefront_description" TEXT,
    "storefront_logo_url" TEXT,
    "storefront_banner_url" TEXT,
    "stripe_connect_account_id" TEXT,
    "stripe_connect_country" TEXT,
    "stripe_connect_details_submitted" BOOLEAN NOT NULL DEFAULT false,
    "stripe_connect_payouts_enabled" BOOLEAN NOT NULL DEFAULT false,
    "stripe_connect_charges_enabled" BOOLEAN NOT NULL DEFAULT false,
    "stripe_connect_updated_at" TIMESTAMP(3),
    "stats_total_listings" INTEGER NOT NULL DEFAULT 0,
    "stats_active_listings" INTEGER NOT NULL DEFAULT 0,
    "stats_total_bookings" INTEGER NOT NULL DEFAULT 0,
    "stats_completed_bookings" INTEGER NOT NULL DEFAULT 0,
    "stats_total_earnings" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stats_total_spent" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stats_profile_views" INTEGER NOT NULL DEFAULT 0,
    "rating_average" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "owner_rating_average" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "owner_rating_count" INTEGER NOT NULL DEFAULT 0,
    "owner_total_listings" INTEGER NOT NULL DEFAULT 0,
    "owner_active_listings" INTEGER NOT NULL DEFAULT 0,
    "owner_completed_bookings" INTEGER NOT NULL DEFAULT 0,
    "owner_total_earnings" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "owner_onboarding_completed_at" TIMESTAMP(3),
    "buyer_rating_average" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "buyer_rating_count" INTEGER NOT NULL DEFAULT 0,
    "buyer_total_bookings" INTEGER NOT NULL DEFAULT 0,
    "buyer_completed_bookings" INTEGER NOT NULL DEFAULT 0,
    "buyer_total_spent" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "buyer_onboarding_completed_at" TIMESTAMP(3),
    "response_rate" INTEGER NOT NULL DEFAULT 0,
    "response_time" "ResponseTimeBucket" NOT NULL DEFAULT 'within_day',
    "pref_language" "PreferredLanguage" NOT NULL DEFAULT 'en',
    "pref_currency" "Currency" NOT NULL DEFAULT 'PKR',
    "pref_notify_email" BOOLEAN NOT NULL DEFAULT true,
    "pref_notify_sms" BOOLEAN NOT NULL DEFAULT true,
    "pref_notify_push" BOOLEAN NOT NULL DEFAULT true,
    "pref_notify_marketing" BOOLEAN NOT NULL DEFAULT false,
    "pref_privacy_show_phone" BOOLEAN NOT NULL DEFAULT true,
    "pref_privacy_show_email" BOOLEAN NOT NULL DEFAULT false,
    "pref_privacy_show_location" BOOLEAN NOT NULL DEFAULT true,
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "two_factor_secret" TEXT,
    "two_factor_enabled_at" TIMESTAMP(3),
    "password_reset_token" TEXT,
    "password_reset_expires" TIMESTAMP(3),
    "password_changed_at" TIMESTAMP(3),
    "login_attempts" INTEGER NOT NULL DEFAULT 0,
    "lock_until" TIMESTAMP(3),
    "last_login" TIMESTAMP(3),
    "last_active" TIMESTAMP(3),
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "suspension_reason" TEXT,
    "suspension_expires" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_identity_documents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "side" "DocumentSide" NOT NULL,
    "public_id" TEXT,
    "url" TEXT,

    CONSTRAINT "user_identity_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_favorites" (
    "user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_favorites_pkey" PRIMARY KEY ("user_id","listing_id")
);

-- CreateTable
CREATE TABLE "user_blocks" (
    "blocker_id" UUID NOT NULL,
    "blocked_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("blocker_id","blocked_id")
);

-- CreateTable
CREATE TABLE "user_reports" (
    "id" UUID NOT NULL,
    "reported_user_id" UUID NOT NULL,
    "reported_by_id" UUID,
    "reason" TEXT,
    "description" TEXT,
    "conversation_id" UUID,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_payment_methods" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "UserPaymentMethodType" NOT NULL,
    "mobile_number" TEXT,
    "account_title" TEXT,
    "card_number_masked" TEXT,
    "card_name" TEXT,
    "expiry_month" TEXT,
    "expiry_year" TEXT,
    "card_brand" TEXT,
    "bank_name" TEXT,
    "account_number_masked" TEXT,
    "branch_code" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_payout_methods" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "UserPayoutMethodType" NOT NULL,
    "mobile_number" TEXT,
    "account_title" TEXT,
    "bank_name" TEXT,
    "account_number_masked" TEXT,
    "branch_code" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_payout_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "device_info" TEXT,

    CONSTRAINT "user_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_2fa_backup_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "user_2fa_backup_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "OrgMemberRole" NOT NULL DEFAULT 'staff',
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_urdu" TEXT,
    "description" TEXT,
    "description_urdu" TEXT,
    "icon" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#4F46E5',
    "image_public_id" TEXT,
    "image_url" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "stats_total_listings" INTEGER NOT NULL DEFAULT 0,
    "stats_active_listings" INTEGER NOT NULL DEFAULT 0,
    "stats_total_bookings" INTEGER NOT NULL DEFAULT 0,
    "seo_meta_title" TEXT,
    "seo_meta_description" TEXT,
    "seo_slug" TEXT,
    "seo_keywords" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subcategories" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_urdu" TEXT,
    "description" TEXT,
    "description_urdu" TEXT,
    "icon" TEXT,
    "image_public_id" TEXT,
    "image_url" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subcategories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subcategory_form_fields" (
    "id" UUID NOT NULL,
    "subcategory_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "label_urdu" TEXT,
    "type" "FormFieldType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "placeholder" TEXT,
    "placeholder_urdu" TEXT,
    "options" TEXT[],
    "validation" JSONB,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "subcategory_form_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "title_urdu" TEXT,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "description_urdu" TEXT,
    "owner_id" UUID NOT NULL,
    "created_by_id" UUID,
    "category" "ListingCategory" NOT NULL,
    "subcategory" TEXT NOT NULL,
    "pricing_hourly" DECIMAL(12,2),
    "pricing_daily" DECIMAL(12,2),
    "pricing_weekly" DECIMAL(12,2),
    "pricing_monthly" DECIMAL(12,2),
    "pricing_currency" "Currency" NOT NULL DEFAULT 'PKR',
    "location_address" TEXT NOT NULL,
    "location_area" TEXT,
    "location_city" "City" NOT NULL,
    "location_lng" DOUBLE PRECISION,
    "location_lat" DOUBLE PRECISION,
    "location_zip" TEXT,
    "features" TEXT[],
    "specifications" JSONB,
    "availability_instant_book" BOOLEAN NOT NULL DEFAULT false,
    "availability_min_rental_duration" INTEGER NOT NULL DEFAULT 1,
    "availability_max_rental_duration" INTEGER NOT NULL DEFAULT 365,
    "availability_from" TIMESTAMP(3),
    "availability_to" TIMESTAMP(3),
    "availability_blocked_dates" TIMESTAMP(3)[],
    "policy_cancellation" "CancellationPolicy" NOT NULL DEFAULT 'flexible',
    "policy_deposit_amount" DECIMAL(12,2),
    "policy_deposit_required" BOOLEAN NOT NULL DEFAULT false,
    "policy_rules" TEXT[],
    "safety_general" TEXT[],
    "safety_emergency_phone" TEXT,
    "safety_emergency_email" TEXT,
    "safety_emergency_available_24x7" BOOLEAN NOT NULL DEFAULT false,
    "disclaimer_damage_enabled" BOOLEAN NOT NULL DEFAULT true,
    "disclaimer_damage_text" TEXT,
    "disclaimer_damage_max_liability" DECIMAL(12,2),
    "disclaimer_damage_insurance_required" BOOLEAN NOT NULL DEFAULT false,
    "disclaimer_lost_items_enabled" BOOLEAN NOT NULL DEFAULT true,
    "disclaimer_lost_items_text" TEXT,
    "disclaimer_lost_items_replacement_value" DECIMAL(12,2),
    "disclaimer_lost_items_reporting_timeframe" TEXT DEFAULT '24 hours',
    "disclaimer_liability_enabled" BOOLEAN NOT NULL DEFAULT true,
    "disclaimer_liability_text" TEXT,
    "disclaimer_terms_accepted_required" BOOLEAN NOT NULL DEFAULT true,
    "disclaimer_terms_last_updated" TIMESTAMP(3),
    "status" "ListingStatus" NOT NULL DEFAULT 'pending',
    "moderation_notes" TEXT,
    "rejection_reason" TEXT,
    "suspension_reason" TEXT,
    "expires_at" TIMESTAMP(3),
    "owner_plan" "SubscriptionPlan" NOT NULL DEFAULT 'free',
    "stats_views" INTEGER NOT NULL DEFAULT 0,
    "stats_favorites" INTEGER NOT NULL DEFAULT 0,
    "stats_inquiries" INTEGER NOT NULL DEFAULT 0,
    "stats_bookings" INTEGER NOT NULL DEFAULT 0,
    "stats_completed_bookings" INTEGER NOT NULL DEFAULT 0,
    "stats_total_earnings" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "rating_average" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "seo_meta_title" TEXT,
    "seo_meta_description" TEXT,
    "seo_keywords" TEXT[],
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "featured_until" TIMESTAMP(3),
    "promoted" BOOLEAN NOT NULL DEFAULT false,
    "promoted_until" TIMESTAMP(3),
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMP(3),
    "verification_badges" "VerificationBadge"[],
    "published_at" TIMESTAMP(3),
    "last_modified" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_images" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "thumbnail_url" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "caption" TEXT,
    "alt_text" TEXT,

    CONSTRAINT "listing_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_videos" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "thumbnail_url" TEXT,
    "duration" INTEGER,
    "caption" TEXT,

    CONSTRAINT "listing_videos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_time_slots" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "day" "DayOfWeek" NOT NULL,
    "start_time" TEXT,
    "end_time" TEXT,
    "available" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "listing_time_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_additional_fees" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "name" TEXT,
    "amount" DECIMAL(12,2),
    "type" "FeeType",
    "description" TEXT,

    CONSTRAINT "listing_additional_fees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_safety_guidelines" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "icon" TEXT,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "listing_safety_guidelines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "booking_id" TEXT NOT NULL,
    "listing_id" UUID NOT NULL,
    "renter_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "duration_value" INTEGER NOT NULL,
    "duration_unit" "DurationUnit" NOT NULL,
    "pricing_price_type" "PriceType" NOT NULL,
    "pricing_unit_price" DECIMAL(12,2) NOT NULL,
    "pricing_subtotal" DECIMAL(12,2) NOT NULL,
    "pricing_service_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pricing_commission_rate" DECIMAL(5,4) NOT NULL DEFAULT 0.10,
    "pricing_commission" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pricing_deposit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pricing_total_amount" DECIMAL(12,2) NOT NULL,
    "pricing_currency" "Currency" NOT NULL DEFAULT 'PKR',
    "guest_count" INTEGER NOT NULL DEFAULT 1,
    "guest_adults" INTEGER NOT NULL DEFAULT 1,
    "guest_children" INTEGER NOT NULL DEFAULT 0,
    "guest_infants" INTEGER NOT NULL DEFAULT 0,
    "status" "BookingStatus" NOT NULL DEFAULT 'pending',
    "payment_status" "BookingPaymentStatus" NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "owner_response_message" TEXT,
    "owner_response_at" TIMESTAMP(3),
    "cancelled_by" "CancelledBy",
    "cancelled_at" TIMESTAMP(3),
    "cancellation_reason" TEXT,
    "refund_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refund_status" "BookingRefundStatus" NOT NULL DEFAULT 'not_applicable',
    "cancellation_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "check_in_scheduled_at" TIMESTAMP(3),
    "check_in_actual_at" TIMESTAMP(3),
    "check_in_confirmed_by_id" UUID,
    "check_in_notes" TEXT,
    "check_out_scheduled_at" TIMESTAMP(3),
    "check_out_actual_at" TIMESTAMP(3),
    "check_out_confirmed_by_id" UUID,
    "check_out_notes" TEXT,
    "damage_report_has_damage" BOOLEAN NOT NULL DEFAULT false,
    "damage_report_description" TEXT,
    "damage_report_estimated_cost" DECIMAL(12,2),
    "terms_accepted" BOOLEAN NOT NULL DEFAULT false,
    "terms_accepted_at" TIMESTAMP(3),
    "terms_accepted_ip" TEXT,
    "terms_accepted_user_agent" TEXT,
    "terms_disclaimers_version" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMP(3),
    "rejected_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "metadata_source" "BookingSource" NOT NULL DEFAULT 'web',
    "metadata_user_agent" TEXT,
    "metadata_ip_address" TEXT,
    "metadata_referrer" TEXT,
    "owner_instructions" TEXT,
    "renter_notes" TEXT,
    "admin_notes" TEXT,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flag_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_extensions" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "requested_by_id" UUID,
    "original_end_date" TIMESTAMP(3),
    "new_end_date" TIMESTAMP(3),
    "additional_amount" DECIMAL(12,2),
    "status" "ExtensionStatus" NOT NULL DEFAULT 'pending',
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_at" TIMESTAMP(3),

    CONSTRAINT "booking_extensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_checkin_photos" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "public_id" TEXT,
    "url" TEXT,
    "caption" TEXT,

    CONSTRAINT "booking_checkin_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_checkout_photos" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "public_id" TEXT,
    "url" TEXT,
    "caption" TEXT,

    CONSTRAINT "booking_checkout_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_damage_photos" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "public_id" TEXT,
    "url" TEXT,
    "caption" TEXT,

    CONSTRAINT "booking_damage_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_special_requests" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "type" TEXT,
    "description" TEXT,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "additional_cost" DECIMAL(12,2) NOT NULL DEFAULT 0,

    CONSTRAINT "booking_special_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "transaction_id" TEXT,
    "stripe_payment_intent_id" TEXT,
    "booking_id" UUID,
    "payer_id" UUID NOT NULL,
    "payee_id" UUID,
    "listing_id" UUID,
    "amount_subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_service_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_commission" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_taxes" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_deposit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amount_total" DECIMAL(12,2) NOT NULL,
    "amount_currency" "Currency" NOT NULL DEFAULT 'PKR',
    "method" "PaymentChannel" NOT NULL,
    "gateway_provider" "GatewayProvider",
    "gateway_transaction_id" TEXT,
    "gateway_reference" TEXT,
    "gateway_response" JSONB,
    "status" "PaymentStatusEnum" NOT NULL DEFAULT 'pending',
    "refund_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refund_reason" TEXT,
    "refund_status" "PaymentRefundStatus" NOT NULL DEFAULT 'none',
    "refund_processed_at" TIMESTAMP(3),
    "refund_id" TEXT,
    "payout_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "payout_status" "PaymentPayoutSubStatus" NOT NULL DEFAULT 'pending',
    "payout_method" TEXT,
    "payout_processed_at" TIMESTAMP(3),
    "payout_id" TEXT,
    "initiated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "description" TEXT,
    "metadata_user_agent" TEXT,
    "metadata_ip_address" TEXT,
    "metadata_device_info" TEXT,
    "webhook_data" JSONB,
    "callback_url" TEXT,
    "return_url" TEXT,
    "risk_score" INTEGER NOT NULL DEFAULT 0,
    "fraud_flags" TEXT[],
    "admin_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'PKR',
    "method" "PayoutChannel" NOT NULL,
    "destination" JSONB,
    "status" "PayoutStatus" NOT NULL DEFAULT 'pending',
    "stripe_transfer_id" TEXT,
    "failure_reason" TEXT,
    "processed_by_id" UUID,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "reviewee_id" UUID NOT NULL,
    "reviewee_role" "OwnerBorrower" NOT NULL,
    "listing_id" UUID,
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL,
    "category_communication" INTEGER,
    "category_cleanliness" INTEGER,
    "category_accuracy" INTEGER,
    "category_value" INTEGER,
    "category_location" INTEGER,
    "response_comment" TEXT,
    "response_responded_at" TIMESTAMP(3),
    "status" "ReviewStatus" NOT NULL DEFAULT 'active',
    "helpful_votes_count" INTEGER NOT NULL DEFAULT 0,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flag_reason" TEXT,
    "moderation_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_helpful_votes" (
    "review_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "voted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_helpful_votes_pkey" PRIMARY KEY ("review_id","user_id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "listing_id" UUID,
    "last_message_content" TEXT,
    "last_message_sender_id" UUID,
    "last_message_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_participants" (
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("conversation_id","user_id")
);

-- CreateTable
CREATE TABLE "conversation_unread_counts" (
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "conversation_unread_counts_pkey" PRIMARY KEY ("conversation_id","user_id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_attachments" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "public_id" TEXT,
    "url" TEXT,
    "type" "MessageAttachmentType" NOT NULL DEFAULT 'image',

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "dispute_id" TEXT NOT NULL,
    "complainant_id" UUID NOT NULL,
    "respondent_id" UUID NOT NULL,
    "booking_id" UUID,
    "listing_id" UUID,
    "category" "DisputeCategory" NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'submitted',
    "priority" "DisputePriority" NOT NULL DEFAULT 'medium',
    "assigned_to_id" UUID,
    "assigned_at" TIMESTAMP(3),
    "resolution_decision" TEXT,
    "resolution_explanation" TEXT,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution_action" "DisputeResolutionAction",
    "respondent_response_submitted" BOOLEAN NOT NULL DEFAULT false,
    "respondent_response_submitted_at" TIMESTAMP(3),
    "respondent_response_text" TEXT,
    "closed_at" TIMESTAMP(3),
    "closure_reason" TEXT,
    "requested_amount" DECIMAL(12,2),
    "awarded_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "requires_urgent_attention" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_evidence" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "type" "EvidenceType" NOT NULL,
    "url" TEXT NOT NULL,
    "description" TEXT,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_respondent_evidence" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "type" TEXT,
    "url" TEXT,
    "description" TEXT,

    CONSTRAINT "dispute_respondent_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_messages" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "sender_role" "DisputeSenderRole" NOT NULL,
    "content" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_message_attachments" (
    "id" UUID NOT NULL,
    "dispute_message_id" UUID NOT NULL,
    "type" TEXT,
    "url" TEXT,

    CONSTRAINT "dispute_message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_message_reads" (
    "dispute_message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_message_reads_pkey" PRIMARY KEY ("dispute_message_id","user_id")
);

-- CreateTable
CREATE TABLE "dispute_timeline" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "performed_by_id" UUID,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,

    CONSTRAINT "dispute_timeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_internal_notes" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_internal_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "admin_role" TEXT,
    "action" TEXT NOT NULL,
    "target_type" "AuditTargetType" NOT NULL,
    "target_id" UUID,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "users_storefront_slug_key" ON "users"("storefront_slug");

-- CreateIndex
CREATE UNIQUE INDEX "user_refresh_tokens_token_key" ON "user_refresh_tokens"("token");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_owner_id_key" ON "organizations"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organization_id_user_id_key" ON "organization_members"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_code_key" ON "categories"("code");

-- CreateIndex
CREATE UNIQUE INDEX "subcategories_category_id_code_key" ON "subcategories"("category_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "listings_slug_key" ON "listings"("slug");

-- CreateIndex
CREATE INDEX "listings_owner_id_idx" ON "listings"("owner_id");

-- CreateIndex
CREATE INDEX "listings_category_subcategory_idx" ON "listings"("category", "subcategory");

-- CreateIndex
CREATE INDEX "listings_location_city_idx" ON "listings"("location_city");

-- CreateIndex
CREATE INDEX "listings_status_idx" ON "listings"("status");

-- CreateIndex
CREATE INDEX "listings_featured_idx" ON "listings"("featured");

-- CreateIndex
CREATE INDEX "listings_rating_average_idx" ON "listings"("rating_average" DESC);

-- CreateIndex
CREATE INDEX "listings_stats_views_idx" ON "listings"("stats_views" DESC);

-- CreateIndex
CREATE INDEX "listings_created_at_idx" ON "listings"("created_at" DESC);

-- CreateIndex
CREATE INDEX "listings_published_at_idx" ON "listings"("published_at" DESC);

-- CreateIndex
CREATE INDEX "listings_category_location_city_status_idx" ON "listings"("category", "location_city", "status");

-- CreateIndex
CREATE INDEX "listings_status_featured_created_at_idx" ON "listings"("status", "featured", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "bookings_booking_id_key" ON "bookings"("booking_id");

-- CreateIndex
CREATE INDEX "bookings_status_idx" ON "bookings"("status");

-- CreateIndex
CREATE INDEX "bookings_payment_status_idx" ON "bookings"("payment_status");

-- CreateIndex
CREATE INDEX "bookings_start_date_end_date_idx" ON "bookings"("start_date", "end_date");

-- CreateIndex
CREATE INDEX "bookings_created_at_idx" ON "bookings"("created_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_requested_at_idx" ON "bookings"("requested_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_renter_id_status_created_at_idx" ON "bookings"("renter_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_owner_id_status_created_at_idx" ON "bookings"("owner_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_listing_id_status_start_date_idx" ON "bookings"("listing_id", "status", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "payments_transaction_id_key" ON "payments"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_stripe_payment_intent_id_key" ON "payments"("stripe_payment_intent_id");

-- CreateIndex
CREATE INDEX "payments_payer_id_status_idx" ON "payments"("payer_id", "status");

-- CreateIndex
CREATE INDEX "payments_payee_id_status_idx" ON "payments"("payee_id", "status");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_method_idx" ON "payments"("method");

-- CreateIndex
CREATE INDEX "payments_gateway_provider_gateway_transaction_id_idx" ON "payments"("gateway_provider", "gateway_transaction_id");

-- CreateIndex
CREATE INDEX "payments_payer_id_status_created_at_idx" ON "payments"("payer_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payments_payee_id_payout_status_created_at_idx" ON "payments"("payee_id", "payout_status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payouts_user_id_status_created_at_idx" ON "payouts"("user_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payouts_status_created_at_idx" ON "payouts"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reviews_reviewee_id_created_at_idx" ON "reviews"("reviewee_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reviews_reviewer_id_created_at_idx" ON "reviews"("reviewer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reviews_listing_id_created_at_idx" ON "reviews"("listing_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reviews_rating_idx" ON "reviews"("rating" DESC);

-- CreateIndex
CREATE INDEX "reviews_status_idx" ON "reviews"("status");

-- CreateIndex
CREATE INDEX "reviews_reviewee_id_status_created_at_idx" ON "reviews"("reviewee_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reviews_listing_id_status_rating_idx" ON "reviews"("listing_id", "status", "rating" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "reviews_booking_id_reviewer_id_reviewee_id_key" ON "reviews"("booking_id", "reviewer_id", "reviewee_id");

-- CreateIndex
CREATE INDEX "conversations_updated_at_idx" ON "conversations"("updated_at" DESC);

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages"("conversation_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "messages_sender_id_idx" ON "messages"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "disputes_seq_key" ON "disputes"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "disputes_dispute_id_key" ON "disputes"("dispute_id");

-- CreateIndex
CREATE INDEX "disputes_complainant_id_created_at_idx" ON "disputes"("complainant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_respondent_id_created_at_idx" ON "disputes"("respondent_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_assigned_to_id_status_idx" ON "disputes"("assigned_to_id", "status");

-- CreateIndex
CREATE INDEX "disputes_status_priority_idx" ON "disputes"("status", "priority");

-- CreateIndex
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs"("created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_logs_admin_id_created_at_idx" ON "admin_audit_logs"("admin_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_logs_target_type_target_id_created_at_idx" ON "admin_audit_logs"("target_type", "target_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_identity_documents" ADD CONSTRAINT "user_identity_documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_owner_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_reports" ADD CONSTRAINT "user_reports_reported_user_id_fkey" FOREIGN KEY ("reported_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_reports" ADD CONSTRAINT "user_reports_reported_by_id_fkey" FOREIGN KEY ("reported_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_reports" ADD CONSTRAINT "user_reports_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_payment_methods" ADD CONSTRAINT "user_payment_methods_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_payout_methods" ADD CONSTRAINT "user_payout_methods_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_refresh_tokens" ADD CONSTRAINT "user_refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_2fa_backup_codes" ADD CONSTRAINT "user_2fa_backup_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcategories" ADD CONSTRAINT "subcategories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcategory_form_fields" ADD CONSTRAINT "subcategory_form_fields_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "subcategories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_images" ADD CONSTRAINT "listing_images_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_videos" ADD CONSTRAINT "listing_videos_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_time_slots" ADD CONSTRAINT "listing_time_slots_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_additional_fees" ADD CONSTRAINT "listing_additional_fees_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_safety_guidelines" ADD CONSTRAINT "listing_safety_guidelines_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_renter_id_fkey" FOREIGN KEY ("renter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_check_in_confirmed_by_id_fkey" FOREIGN KEY ("check_in_confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_check_out_confirmed_by_id_fkey" FOREIGN KEY ("check_out_confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_extensions" ADD CONSTRAINT "booking_extensions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_extensions" ADD CONSTRAINT "booking_extensions_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_checkin_photos" ADD CONSTRAINT "booking_checkin_photos_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_checkout_photos" ADD CONSTRAINT "booking_checkout_photos_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_damage_photos" ADD CONSTRAINT "booking_damage_photos_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_special_requests" ADD CONSTRAINT "booking_special_requests_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payer_id_fkey" FOREIGN KEY ("payer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_processed_by_id_fkey" FOREIGN KEY ("processed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reviewee_id_fkey" FOREIGN KEY ("reviewee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_message_sender_id_fkey" FOREIGN KEY ("last_message_sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_unread_counts" ADD CONSTRAINT "conversation_unread_counts_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_unread_counts" ADD CONSTRAINT "conversation_unread_counts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_complainant_id_fkey" FOREIGN KEY ("complainant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_respondent_id_fkey" FOREIGN KEY ("respondent_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_evidence" ADD CONSTRAINT "dispute_evidence_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_respondent_evidence" ADD CONSTRAINT "dispute_respondent_evidence_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_messages" ADD CONSTRAINT "dispute_messages_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_messages" ADD CONSTRAINT "dispute_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_message_attachments" ADD CONSTRAINT "dispute_message_attachments_dispute_message_id_fkey" FOREIGN KEY ("dispute_message_id") REFERENCES "dispute_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_message_reads" ADD CONSTRAINT "dispute_message_reads_dispute_message_id_fkey" FOREIGN KEY ("dispute_message_id") REFERENCES "dispute_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_message_reads" ADD CONSTRAINT "dispute_message_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_timeline" ADD CONSTRAINT "dispute_timeline_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_timeline" ADD CONSTRAINT "dispute_timeline_performed_by_id_fkey" FOREIGN KEY ("performed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_internal_notes" ADD CONSTRAINT "dispute_internal_notes_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_internal_notes" ADD CONSTRAINT "dispute_internal_notes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
