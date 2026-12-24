import axios from 'axios';
import { emitToast } from '../utils/toastEvents.js';

export const TOKEN_STORAGE_KEY = 'dcp_access_token';
export const AUTH_EXPIRED_EVENT = 'dcp:auth-expired';

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url = error?.config?.url || '';
    if (status === 401 && !url.includes('/auth/')) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      error.isSessionExpired = true;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
        emitToast({
          type: 'warning',
          message: 'Your session has expired. Please sign in again.',
          dedupeKey: 'auth-expired',
        });
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
