import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig } from 'axios';
import { getConfig } from './runtimeConfig';

// API base URL from runtime config (falls back to build-time env, then '/api/v1')
const API_BASE_URL = getConfig('API_BASE_URL');

// Create axios instance with default config
const api: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000, // generous timeout to survive Render free-tier cold starts
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true, // Important: Send cookies with requests
});

// Request interceptor
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

// Response interceptor - handle errors and token refresh
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    
    // Handle 401 - try to refresh token
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true;
      
      try {
        // Try to refresh the token (cookies are sent automatically)
        await axios.post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true });
        
        // Retry the original request
        return api(originalRequest);
      } catch {
        // Refresh failed, redirect to login
        window.location.href = '/login';
      }
    }
    
    return Promise.reject(error);
  }
);

// API Types
export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, string[]>;
  };
}

// Auth API
export const authApi = {
  register: (data: { email: string; phone: string; password: string; fullName: string; role: string }) =>
    api.post('/auth/register', data),
  login: (data: { email?: string; phone?: string; password: string }) =>
    api.post('/auth/login', data),
  verifyOTP: (data: { userId: string; otp: string; type: 'email' | 'phone' }) =>
    api.post('/auth/verify-otp', data),
  resendOTP: (data: { userId: string; type: 'email' | 'phone' }) =>
    api.post('/auth/resend-otp', data),
  selectRole: (data: { role: 'owner' | 'borrower' | 'both' }) =>
    api.post('/auth/select-role', data),
  refreshToken: (refreshToken: string) =>
    api.post('/auth/refresh', { refreshToken }),
  logout: () => api.post('/auth/logout'),
  forgotPassword: (email: string) =>
    api.post('/auth/forgot-password', { email }),
  resetPassword: (data: { token: string; newPassword: string }) =>
    api.post('/auth/reset-password', data),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    api.post('/auth/change-password', data),
  deleteAccount: (password: string) =>
    api.delete('/auth/delete-account', { data: { password } }),
  deactivateAccount: (password: string) =>
    api.post('/auth/deactivate-account', { password }),
  // 2FA
  get2FAStatus: () => api.get('/auth/2fa/status'),
  setup2FA: () => api.post('/auth/2fa/setup'),
  verify2FA: (token: string) => api.post('/auth/2fa/verify', { token }),
  disable2FA: (data: { password: string; token?: string }) => api.post('/auth/2fa/disable', data),
  regenerateBackupCodes: (password: string) => api.post('/auth/2fa/backup-codes', { password }),
};

// User API
export const userApi = {
  getProfile: () => api.get('/users/profile'),
  updateProfile: (data: FormData | object) => {
    // If data is FormData, don't set Content-Type header (let browser set it with boundary)
    if (data instanceof FormData) {
      return api.patch('/users/profile', data, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
    }
    return api.patch('/users/profile', data);
  },
  getVerificationStatus: () => api.get('/users/verification'),
  uploadIDDocument: (data: FormData) =>
    api.post('/users/verification/id', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  verifyBiometric: (data: FormData) =>
    api.post('/users/verification/biometric', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  getUserStats: () => api.get('/users/stats'),
  getDashboardOverview: () => api.get('/users/dashboard-overview'),
  getPublicProfile: (userId: string) => api.get(`/users/${userId}`),
  getReviews: (userId: string, params?: { page?: number; limit?: number }) =>
    api.get(`/users/${userId}/reviews`, { params }),
  addReview: (userId: string, data: { rating: number; comment: string; bookingId: string }) =>
    api.post(`/users/${userId}/reviews`, data),
};

// Categories API
export const categoryApi = {
  getAll: () => api.get('/categories'),
  getById: (categoryId: string) => api.get(`/categories/${categoryId}`),
  getSubcategories: (categoryId: string) => api.get(`/categories/${categoryId}/subcategories`),
  getDynamicFields: (subcategoryId: string) => api.get(`/categories/fields/${subcategoryId}`),
};

// Listings API
export const listingApi = {
  create: (data: FormData) => api.post('/listings', data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  update: (listingId: string, data: FormData) => api.put(`/listings/${listingId}`, data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  delete: (listingId: string) => api.delete(`/listings/${listingId}`),
  getById: (listingId: string) => api.get(`/listings/${listingId}`),
  getMyListings: (params?: { page?: number; limit?: number; status?: string }) =>
    api.get('/listings/user/my-listings', { params }),
  search: (params: {
    query?: string;
    category?: string;
    subcategory?: string;
    location?: string;
    lat?: number;
    lng?: number;
    radius?: number;
    minPrice?: number;
    maxPrice?: number;
    priceType?: 'hourly' | 'daily' | 'weekly' | 'monthly';
    startDate?: string;
    endDate?: string;
    verified?: boolean;
    instantBook?: boolean;
    minRating?: number;
    sort?: string;
    page?: number;
    limit?: number;
  }) => api.get('/listings', { params }),
  getSimilar: (listingId: string) => api.get(`/listings/${listingId}/similar`),
  getAvailability: (listingId: string, params: { startDate: string; endDate: string }) =>
    api.get(`/listings/${listingId}/availability`, { params }),
  updateAvailability: (listingId: string, data: { dates: string[]; available: boolean }) =>
    api.patch(`/listings/${listingId}/availability`, data),
  uploadMedia: (listingId: string, data: FormData) =>
    api.post(`/listings/${listingId}/media`, data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  deleteMedia: (listingId: string, mediaId: string) =>
    api.delete(`/listings/${listingId}/media/${mediaId}`),
  toggleFavorite: (listingId: string) => api.post(`/listings/${listingId}/favorite`),
  getFavorites: (params?: { page?: number; limit?: number }) =>
    api.get('/listings/favorites', { params }),
  renew: (listingId: string) => api.put(`/listings/${listingId}/renew`),
  report: (listingId: string, data: { reason: string; description: string }) =>
    api.post(`/listings/${listingId}/report`, data),
  getReviews: (listingId: string, params?: { page?: number; limit?: number; sort?: string }) =>
    api.get(`/listings/${listingId}/reviews`, { params }),
  featureWithCredit: (listingId: string) => api.post(`/listings/${listingId}/feature/use-credit`),
  featureCreatePayment: (listingId: string) => api.post(`/listings/${listingId}/feature/create-payment`),
  featureConfirm: (listingId: string, data: { paymentIntentId: string }) =>
    api.post(`/listings/${listingId}/feature/confirm`, data),
  // Business-tier bulk listing import
  getBulkUploadTemplate: () => api.get('/listings/bulk-upload/template', { responseType: 'blob' }),
  bulkUpload: (data: FormData) => api.post('/listings/bulk-upload', data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
};

// Bookings API
export const bookingApi = {
  create: (data: {
    listingId: string;
    startDate: string;
    endDate: string;
    message?: string;
    disclaimerAccepted?: boolean;
  }) => api.post('/bookings', data),
  getById: (bookingId: string) => api.get(`/bookings/${bookingId}`),
  getMyBookings: (params?: { page?: number; limit?: number; status?: string; type?: 'renter' | 'owner' }) =>
    api.get('/bookings', { params }),
  approve: (bookingId: string) => api.put(`/bookings/${bookingId}/status`, { status: 'approved' }),
  reject: (bookingId: string, data: { reason?: string }) =>
    api.put(`/bookings/${bookingId}/status`, { status: 'rejected', ...data }),
  cancel: (bookingId: string, data: { reason?: string }) =>
    api.put(`/bookings/${bookingId}/status`, { status: 'cancelled', ...data }),
  complete: (bookingId: string) => api.put(`/bookings/${bookingId}/status`, { status: 'completed' }),
  addReview: (bookingId: string, data: { rating: number; comment: string }) =>
    api.post(`/bookings/${bookingId}/review`, data),
};

// Payments API
export const paymentApi = {
  createIntent: (data: { bookingId?: string; amount: number; currency?: string }) =>
    api.post('/payments/create-intent', data),
  confirm: (data: { paymentIntentId: string }) =>
    api.post('/payments/confirm', data),
  getStatus: (paymentIntentId: string) =>
    api.get(`/payments/status/${paymentIntentId}`),
  verify: (paymentId: string) => api.get(`/payments/${paymentId}/verify`),
  getHistory: (params?: { page?: number; limit?: number }) =>
    api.get('/payments/history', { params }),
  getMethods: () => api.get('/payments/methods'),
  addMethod: (data: { type: string; details: Record<string, string> }) =>
    api.post('/payments/methods', data),
  deleteMethod: (methodId: string) => api.delete(`/payments/methods/${methodId}`),
  setDefaultMethod: (methodId: string) => api.put(`/payments/methods/${methodId}/default`),
};

// Earnings & Payouts API (owner only)
export const earningsApi = {
  getSummary: (period?: 'week' | 'month' | 'year' | 'all') =>
    api.get('/earnings/summary', { params: { period } }),
  getTransactions: (params?: { page?: number; limit?: number }) =>
    api.get('/earnings/transactions', { params }),
  requestPayout: (method: 'stripe' | 'bank_transfer' | 'jazzcash' | 'easypaisa') =>
    api.post('/earnings/payout', { method }),
  getPayoutMethods: () => api.get('/earnings/payout-methods'),
  addPayoutMethod: (data: {
    type: 'bank_transfer' | 'jazzcash' | 'easypaisa';
    details: {
      mobileNumber?: string;
      accountTitle?: string;
      bankName?: string;
      accountNumber?: string;
      branchCode?: string;
    };
    isDefault?: boolean;
  }) => api.post('/earnings/payout-methods', data),
  deletePayoutMethod: (methodId: string) => api.delete(`/earnings/payout-methods/${methodId}`),
  getConnectStatus: () => api.get('/earnings/connect/status'),
  startConnectOnboarding: () => api.post('/earnings/connect/onboard'),
  syncConnectStatus: () => api.post('/earnings/connect/sync'),
};

// Subscription API
export const subscriptionApi = {
  getPlans: () => api.get('/subscriptions/plans'),
  getCurrentPlan: () => api.get('/subscriptions/current'),
  subscribe: (data: { planId: string; paymentIntentId?: string }) =>
    api.post('/subscriptions/subscribe', data),
  cancel: () => api.post('/subscriptions/cancel'),
  createPayment: (planId: string) =>
    api.post('/subscriptions/create-payment', { planId }),
  checkLimits: () => api.get('/subscriptions/check-limits'),
  sync: () => api.post('/subscriptions/sync'),
};

// Organizations API (Business-tier multi-user team accounts)
export const organizationApi = {
  getMine: () => api.get('/organizations/me'),
  addMember: (email: string) => api.post('/organizations/members', { email }),
  updateMemberRole: (userId: string, role: 'admin' | 'staff') =>
    api.put(`/organizations/members/${userId}`, { role }),
  removeMember: (userId: string) => api.delete(`/organizations/members/${userId}`),
};

// Storefront API (Pro/Business brand pages)
export const storefrontApi = {
  getSettings: () => api.get('/storefront/me/settings'),
  update: (data: {
    slug?: string;
    name?: string;
    tagline?: string;
    description?: string;
    logoUrl?: string;
    bannerUrl?: string;
    enabled?: boolean;
  }) => api.put('/storefront', data),
  getPublic: (slug: string) => api.get(`/storefront/${slug}`),
};

// Messages API
export const messageApi = {
  getConversations: (params?: { page?: number; limit?: number }) =>
    api.get('/messages', { params }),
  getMessages: (conversationId: string, params?: { page?: number; limit?: number }) =>
    api.get(`/messages/${conversationId}/messages`, { params }),
  createConversation: (data: { participantId: string; listingId?: string; content?: string }) =>
    api.post('/messages', data),
  sendMessage: (conversationId: string, data: { content: string }) =>
    api.post(`/messages/${conversationId}/messages`, data),
  sendAttachment: (conversationId: string, data: FormData) =>
    api.post(`/messages/${conversationId}/messages`, data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  markAsRead: (conversationId: string) =>
    api.post(`/messages/${conversationId}/read`),
};

// Marketplace safety controls (block/report a user) — see
// docs/redesign/06-messages.md.
export const safetyApi = {
  toggleBlock: (userId: string) => api.post(`/users/${userId}/block`),
  reportUser: (userId: string, data: { reason: string; description?: string; conversationId?: string }) =>
    api.post(`/users/${userId}/report`, data),
};

// Admin API (Super Admin only)
export const adminApi = {
  // Dashboard
  getDashboard: () => api.get('/admin/dashboard'),
  
  // User Management
  getUsers: (params?: { page?: number; limit?: number; search?: string; status?: string; role?: string }) =>
    api.get('/admin/users', { params }),
  getUser: (userId: string) => api.get(`/admin/users/${userId}`),
  updateUserStatus: (userId: string, data: { status: string; reason?: string }) =>
    api.put(`/admin/users/${userId}/status`, data),
  verifyUser: (userId: string, type: string) =>
    api.put(`/admin/users/${userId}/verify`, { type }),
  updateUserRole: (userId: string, isAdmin: boolean) =>
    api.put(`/admin/users/${userId}/role`, { isAdmin }),
  setAdminRole: (userId: string, adminRole: 'none' | 'support' | 'finance' | 'superadmin') =>
    api.put(`/admin/users/${userId}/admin-role`, { adminRole }),
  deleteUser: (userId: string) => api.delete(`/admin/users/${userId}`),
  
  // Listing Management
  getListings: (params?: { page?: number; limit?: number; status?: string; category?: string; search?: string }) =>
    api.get('/admin/listings', { params }),
  updateListingStatus: (listingId: string, data: { status: string; reason?: string }) =>
    api.put(`/admin/listings/${listingId}/status`, data),
  verifyListing: (listingId: string, verified: boolean) =>
    api.put(`/admin/listings/${listingId}/verify`, { verified }),
  featureListing: (listingId: string, featured: boolean) =>
    api.put(`/admin/listings/${listingId}/feature`, { featured }),
  deleteListing: (listingId: string) => api.delete(`/admin/listings/${listingId}`),
  
  // Verification Management
  getVerifications: (params?: { page?: number; limit?: number; type?: string; status?: string }) =>
    api.get('/admin/verifications', { params }),
  approveVerification: (userId: string, type: string) =>
    api.put(`/admin/verifications/${userId}/approve`, { type }),
  rejectVerification: (userId: string, type: string, reason: string) =>
    api.put(`/admin/verifications/${userId}/reject`, { type, reason }),
  
  // Booking Management
  getBookings: (params?: { page?: number; limit?: number; status?: string }) =>
    api.get('/admin/bookings', { params }),

  // Payout Oversight
  getPayouts: (params?: { page?: number; limit?: number; status?: string }) =>
    api.get('/admin/payouts', { params }),
  markPayoutPaid: (payoutId: string) => api.put(`/admin/payouts/${payoutId}/mark-paid`),
  markPayoutFailed: (payoutId: string, reason?: string) =>
    api.put(`/admin/payouts/${payoutId}/mark-failed`, { reason }),

  // Report / Abuse Queue
  getReports: () => api.get('/admin/reports'),
  dismissReport: (userId: string, reportId: string) =>
    api.put(`/admin/reports/${userId}/${reportId}/dismiss`),

  // Audit Log
  getAuditLog: (params?: { page?: number; limit?: number; admin?: string; targetType?: string }) =>
    api.get('/admin/audit-log', { params }),

  // Analytics
  getRevenueAnalytics: (period?: number) =>
    api.get('/admin/analytics/revenue', { params: { period } }),
  getUserAnalytics: (period?: number) =>
    api.get('/admin/analytics/users', { params: { period } }),
  getListingAnalytics: (period?: number) =>
    api.get('/admin/analytics/listings', { params: { period } }),
  
  // Category Management
  getCategories: () => api.get('/admin/settings/categories'),
  createCategory: (data: any) => api.post('/admin/settings/categories', data),
  updateCategory: (categoryId: string, data: any) =>
    api.put(`/admin/settings/categories/${categoryId}`, data),
  deleteCategory: (categoryId: string) =>
    api.delete(`/admin/settings/categories/${categoryId}`),
};

export default api;
