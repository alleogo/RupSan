import axios from 'axios';
import { describeRequest, startTask, updateTask, endTask } from './processing';

// In production the backend is served from the same domain under /api (see vercel.json);
// in local dev it runs on port 4000. REACT_APP_API_URL overrides both.
const API_ORIGIN = (process.env.REACT_APP_API_URL ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:4000')).replace(/\/$/, '');

const api = axios.create({
  baseURL: `${API_ORIGIN}/api/v1`,
});

// Add a request interceptor to attach the JWT token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Files are sent through the hosting provider (Vercel), which refuses requests over about 4.5 MB
// before they reach the app. Say so plainly instead of failing with an unclear error.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const uploadSize = (data) => (typeof FormData !== 'undefined' && data instanceof FormData
  ? [...data.values()].reduce((n, v) => n + (typeof Blob !== 'undefined' && v instanceof Blob ? v.size : 0), 0)
  : 0);
api.interceptors.request.use((config) => {
  if (uploadSize(config.data) > MAX_UPLOAD_BYTES) {
    const mb = (uploadSize(config.data) / 1024 / 1024).toFixed(1);
    return Promise.reject(Object.assign(new Error('Upload too large'), {
      config,
      response: { status: 413, data: { success: false, message: `The file${config.data.getAll && [...config.data.values()].filter(v => v instanceof Blob).length > 1 ? 's are' : ' is'} ${mb} MB; uploads can be up to 4 MB. For a PDF, try "Save as PDF" again or a PDF compressor; for a photo, a smaller size.` } }
    }));
  }
  return config;
});

// The processing pop-up: requests that change something say what's happening while they run,
// with upload progress for files
api.interceptors.request.use((config) => {
  const what = describeRequest(config);
  if (what) {
    const id = startTask(what);
    config.taskId = id;
    if (what.upload) {
      const own = config.onUploadProgress;
      config.onUploadProgress = (e) => {
        updateTask(id, { progress: e.total ? e.loaded / e.total : (e.progress || 0) });
        if (own) own(e);
      };
    }
  }
  return config;
});
api.interceptors.response.use(
  (response) => { if (response.config && response.config.taskId) endTask(response.config.taskId); return response; },
  (error) => {
    if (error.config && error.config.taskId) endTask(error.config.taskId);
    // Errors from the hosting provider (not the app) aren't JSON: give them a readable message
    const res = error.response;
    if (res && (!res.data || typeof res.data !== 'object' || !res.data.message)) {
      const message = res.status === 504 ? 'The server took too long to answer, so this was stopped. Please try again.'
        : res.status === 413 ? 'The upload is too large. Uploads can be up to 4 MB.'
        : res.status >= 500 ? `Something went wrong on the server (error ${res.status}). Please try again.`
        : null;
      if (message) res.data = { success: false, message };
    } else if (!res && error.code !== 'ERR_CANCELED') {
      error.response = { status: 0, data: { success: false, message: "Couldn't reach the server. Check your internet connection and try again." } };
    }
    return Promise.reject(error);
  }
);

export const authApi = {
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (data) => api.post('/auth/reset-password', data), // { email, otp, password }
  getPendingManagers: () => api.get('/auth/pending-managers'),
  approveManager: (managerId, action) => api.post('/auth/approve-manager', { managerId, action })
};

export const yatraApi = {
  getAll: () => api.get('/yatra'),
  getById: (id) => api.get(`/yatra/${id}`),
  search: (params) => api.get('/yatra/search', { params }), // Super Admin
  create: (data) => api.post('/yatra', data), // data can be FormData
  update: (id, data) => api.put(`/yatra/${id}`, data), // data can be FormData
  delete: (id) => api.delete(`/yatra/${id}`)
};

// A yatra's managers: hand over / share requests, and direct assignment by centre admins
export const yatraManagerApi = {
  get: (yatraId) => api.get(`/yatra-managers/${yatraId}`),
  request: (yatraId, data) => api.post(`/yatra-managers/${yatraId}/requests`, data), // { to, mode: 'handover' | 'share' }
  assign: (yatraId, data) => api.post(`/yatra-managers/${yatraId}/assign`, data),
  removeCoManager: (yatraId, userId) => api.delete(`/yatra-managers/${yatraId}/co-managers/${userId}`),
  incoming: () => api.get('/yatra-managers/requests/incoming'),
  respond: (requestId, action) => api.post(`/yatra-managers/requests/${requestId}/${action}`) // accept | decline | cancel
};

// A yatra's seat allotment sheet
export const ticketSheetApi = {
  get: (yatraId) => api.get(`/ticket-sheet/${yatraId}`),
  saveAllotments: (yatraId, changes) => api.put(`/ticket-sheet/${yatraId}/allotments`, { changes }, { processing: false }), // [{ ticket, passenger, allottedTo?, cancelled? }]; saves as you type
  shareLink: (yatraId, action) => api.post(`/ticket-sheet/${yatraId}/share-link`, { action }), // create | replace | off
  editorCandidates: (yatraId) => api.get(`/ticket-sheet/${yatraId}/editor-candidates`),
  setEditors: (yatraId, userIds) => api.put(`/ticket-sheet/${yatraId}/editors`, { userIds }),
  publicView: (token) => api.get(`/ticket-sheet/public/${token}`),
  addItinerary: (yatraId, item) => api.post(`/ticket-sheet/${yatraId}/itinerary`, item),
  updateItinerary: (yatraId, itemId, item) => api.put(`/ticket-sheet/${yatraId}/itinerary/${itemId}`, item),
  deleteItinerary: (yatraId, itemId) => api.delete(`/ticket-sheet/${yatraId}/itinerary/${itemId}`),
  mergeJourneys: (yatraId, keys, name) => api.post(`/ticket-sheet/${yatraId}/merges`, { keys, name }),
  unmergeJourneys: (yatraId, mergeId) => api.delete(`/ticket-sheet/${yatraId}/merges/${mergeId}`)
};

// Services allotment: services added by hand, each with the people allotted to it
export const serviceApi = {
  list: (yatraId) => api.get(`/services/${yatraId}`),
  add: (yatraId, data) => api.post(`/services/${yatraId}`, data),                       // { name, description }
  update: (yatraId, id, data) => api.put(`/services/${yatraId}/${id}`, data),
  remove: (yatraId, id) => api.delete(`/services/${yatraId}/${id}`),
  addPeople: (yatraId, id, data) => api.post(`/services/${yatraId}/${id}/people`, data),  // { users, names }
  setNotes: (yatraId, id, notes) => api.put(`/services/${yatraId}/${id}/people`, { notes }, { processing: false }), // [{ id, note }]; saves as you type
  removePeople: (yatraId, id, ids) => api.post(`/services/${yatraId}/${id}/people/remove`, { ids })
};

// Expenses participants ask a yatra's managers to accept and settle
export const expenseRequestApi = {
  list: (yatraId) => api.get(`/expense-requests/${yatraId}`),
  create: (yatraId, formData) => api.post(`/expense-requests/${yatraId}`, formData),
  resubmit: (id, formData) => api.put(`/expense-requests/item/${id}`, formData),
  withdraw: (id) => api.delete(`/expense-requests/item/${id}`),
  sendBack: (id, comment) => api.post(`/expense-requests/item/${id}/send-back`, { comment }),
  accept: (id, comment) => api.post(`/expense-requests/item/${id}/accept`, { comment }),
  settle: (id, comment) => api.post(`/expense-requests/item/${id}/settle`, { comment })
};

export const expenseApi = {
  getAll: (yatraId) => api.get(`/expense/${yatraId}`),
  add: (data) => api.post('/expense/add', data),
  update: (id, data) => api.put(`/expense/${id}`, data),
  delete: (id) => api.delete(`/expense/${id}`)
};

export const transactionApi = {
  getSummary: (params) => api.get('/transaction/summary', { params }),
  getAll: (params) => api.get('/transaction', { params }),
  add: (data) => api.post('/transaction/add', data), // data can be FormData (payment proof)
  update: (id, data) => api.put(`/transaction/${id}`, data), // data can be FormData (payment proof)
  delete: (id) => api.delete(`/transaction/${id}`),
  bulkDelete: (ids) => api.post('/transaction/bulk-delete', { ids }),
  getCategories: (params) => api.get('/transaction/categories', { params }),
  getDeleted: (params) => api.get('/transaction/deleted', { params }),
  restore: (id) => api.post(`/transaction/${id}/restore`),
  history: (id) => api.get(`/transaction/${id}/history`),
  // Super Admin: entries from before centre accounts
  unassigned: () => api.get('/transaction/unassigned'),
  assignUnassigned: (recordedBy, centreId) => api.post('/transaction/unassigned/assign', { recordedBy, centreId }),
  getMonthly: (params) => api.get('/transaction/monthly', { params }),
  getBreakdown: (params) => api.get('/transaction/breakdown', { params }),
  exportCsv: (params) => api.get('/transaction/export', { params, responseType: 'blob' })
};

export const ticketApi = {
  getAll: (yatraId) => api.get(`/ticket/${yatraId}`),
  setCancelled: (yatraId, key, count) => api.put(`/ticket/cancelled/${yatraId}`, { key, count }, { processing: false }), // per journey
  add: (data) => api.post('/ticket/add', data),
  update: (id, data) => api.put(`/ticket/${id}`, data),
  delete: (id) => api.delete(`/ticket/${id}`),
  readAgain: (id, label) => api.post(`/ticket/${id}/read`, null, label ? { processing: label } : undefined), // read the ticket PDF again
  readNew: (yatraId) => api.post(`/ticket/read-new/${yatraId}`),  // read tickets uploaded before PDFs were read
  readFares: (yatraId) => api.post(`/ticket/read-fares/${yatraId}`),  // find the fare on tickets read before fares were read
  updateDetails: (id, details) => api.put(`/ticket/${id}/details`, details)
};

export const registrationApi = {
  getAll: (yatraId, params) => api.get(`/registration/${yatraId}`, { params }),
  register: (data) => api.post('/registration/register', data), // Now handles FormData
  approve: (id, action) => api.put(`/registration/approve/${id}`, { action }),
  updateDetails: (id, data) => api.put(`/registration/${id}/details`, data),
  delete: (id) => api.delete(`/registration/${id}`),
  peopleToAdd: (yatraId, search) => api.get(`/registration/${yatraId}/people-to-add`, { params: { search } }),
  addManually: (yatraId, data) => api.post(`/registration/${yatraId}/manual`, data),
  myStatus: (yatraId) => api.get(`/registration/my-status/${yatraId}`),
  myRegistrations: () => api.get('/registration/my-registrations')
};

export const userApi = {
  getAll: (params) => api.get('/user/all', { params }),
  getUnverified: () => api.get('/user/unverified'),
  verify: (id, action) => api.put(`/user/verify/${id}`, { action }),
  changeRole: (id, data) => api.put(`/user/${id}/role`, data), // { role: 'Manager' | 'Participant', until?, note? }
  adminUpdate: (id, data) => api.put(`/user/${id}`, data), // Super Admin: { firstName, lastName, email, phoneNumber, centreId, role, status, verificationStatus }
  uploadAadharCard: (formData) => api.post('/user/aadhar-card', formData),
  aadharCardImage: (id) => api.get(`/user/${id}/aadhar-card`, { responseType: 'blob' })
};

export const centreApi = {
  list: () => api.get('/centres'),
  // Super Admin
  manage: () => api.get('/centres/manage'),
  create: (fields) => api.post('/centres', fields), // { name, description, place, location, pm: { name, phone, email } }
  update: (id, fields) => api.put(`/centres/${id}`, fields),
  details: (id) => api.get(`/centres/${id}/details`), // members of the centre and the Super Admin
  remove: (id) => api.delete(`/centres/${id}`),
  appointAdmin: (id, userId, previousAdminRole) => api.put(`/centres/${id}/admin`, { userId, previousAdminRole }),
  changeAdminRole: (id, role) => api.put(`/centres/${id}/admin/role`, { role }),
  changeUnassignedAdminRole: (userId, role) => api.put(`/centres/unassigned-admins/${userId}/role`, { role }),
  // Centre admin / co-admins
  mine: () => api.get('/centres/mine'),
  addCoAdmin: (userId) => api.post('/centres/mine/co-admins', { userId }),
  removeCoAdmin: (userId, role) => api.delete(`/centres/mine/co-admins/${userId}`, { data: { role } })
};

export const accountAccessApi = {
  me: () => api.get('/account-access/me'),
  list: () => api.get('/account-access'),
  grant: (userId, level, expiresOn) => api.put('/account-access', { userId, level, expiresOn }),
  revoke: (userId) => api.delete(`/account-access/${userId}`)
};

export const roleRequestApi = {
  create: (data) => api.post('/role-request', data),
  mine: () => api.get('/role-request/mine'),
  cancel: (id) => api.post(`/role-request/${id}/cancel`),
  endMyAccess: () => api.post('/role-request/end-access'),
  list: (status) => api.get('/role-request', { params: { status } }),
  review: (id, data) => api.post(`/role-request/${id}/review`, data),
  revoke: (id, note) => api.post(`/role-request/${id}/revoke`, { note })
};

// What's waiting for the signed-in person (checked every 30 seconds; see context/PendingContext.js)
export const pendingApi = {
  counts: () => api.get('/pending/counts', { processing: false })
};

export const settingsApi = {
  get: () => api.get('/settings'),
  update: (data) => api.put('/settings', data, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
};

export const reviewApi = {
  getAll: (yatraId) => api.get(`/review/${yatraId}`),
  add: (data) => api.post('/review/add', data),
  update: (id, data) => api.put(`/review/${id}`, data)
};

export const getMediaUrl = (path) => {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  return `${API_ORIGIN}${path}`;
};

// Optimised image URL for <img> tags: Cloudinary images get automatic format (WebP/AVIF) and quality,
// and are capped at `width` pixels. Other URLs are returned unchanged. Use getMediaUrl for links to originals.
export const getImageUrl = (path, width) => {
  const url = getMediaUrl(path);
  if (!url.includes('res.cloudinary.com/') || !url.includes('/image/upload/')) return url;
  const transforms = ['f_auto', 'q_auto', ...(width ? [`w_${width}`, 'c_limit'] : [])].join(',');
  return url.replace('/image/upload/', `/image/upload/${transforms}/`);
};

export default api;
