import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getApiErrorMessage } from '../utils/formatters.js';
import { TOAST_DISMISS_EVENT, TOAST_SHOW_EVENT } from '../utils/toastEvents.js';

const ToastContext = createContext(null);

const MAX_VISIBLE_TOASTS = 5;

const DEFAULT_DURATIONS = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 6000,
};

const VALID_TYPES = new Set(['success', 'error', 'warning', 'info']);

function normalizeToastType(type) {
  return VALID_TYPES.has(type) ? type : 'info';
}

function generateToastId() {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toastsRef = useRef([]);
  const timersRef = useRef(new Map());

  const clearTimer = useCallback((id) => {
    const timerId = timersRef.current.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (idOrKey) => {
      if (!idOrKey) return;
      const target = toastsRef.current.find(
        (item) => item.id === idOrKey || item.dedupeKey === idOrKey
      );
      if (!target) return;
      clearTimer(target.id);
      const next = toastsRef.current.filter((item) => item.id !== target.id);
      toastsRef.current = next;
      setToasts(next);
    },
    [clearTimer]
  );

  const clearToasts = useCallback(() => {
    for (const timerId of timersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    timersRef.current.clear();
    toastsRef.current = [];
    setToasts([]);
  }, []);

  const scheduleDismiss = useCallback(
    (id, duration) => {
      clearTimer(id);
      if (!Number.isFinite(duration) || duration <= 0) {
        return;
      }
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(id);
        const next = toastsRef.current.filter((item) => item.id !== id);
        toastsRef.current = next;
        setToasts(next);
      }, duration);
      timersRef.current.set(id, timerId);
    },
    [clearTimer]
  );

  const showToast = useCallback(
    (input, maybeOptions = {}) => {
      const config =
        typeof input === 'string'
          ? { ...maybeOptions, message: input }
          : { ...(input || {}), ...(maybeOptions || {}) };

      const type = normalizeToastType(config.type);
      const message = String(config.message ?? '').trim();
      if (!message) return null;

      const title = config.title ? String(config.title).trim() : '';
      const duration =
        typeof config.duration === 'number' &&
        Number.isFinite(config.duration) &&
        config.duration >= 0
          ? config.duration
          : DEFAULT_DURATIONS[type];

      const dedupeKey = String(
        config.dedupeKey || config.id || `${type}:${title}:${message}`
      );

      const existing = toastsRef.current.find(
        (item) => item.dedupeKey === dedupeKey
      );
      if (existing) {
        const updated = toastsRef.current.map((item) =>
          item.id === existing.id
            ? { ...item, type, title, message, duration }
            : item
        );
        toastsRef.current = updated;
        setToasts(updated);
        scheduleDismiss(existing.id, duration);
        return existing.id;
      }

      const id = config.id ? String(config.id) : generateToastId();
      const nextToast = {
        id,
        type,
        title,
        message,
        duration,
        dedupeKey,
      };

      const nextList = [...toastsRef.current, nextToast];
      while (nextList.length > MAX_VISIBLE_TOASTS) {
        const dropIndex = nextList.findIndex(
          (item, index) => index < nextList.length - 1 && item.duration > 0
        );
        const removeIdx = dropIndex >= 0 ? dropIndex : 0;
        const [removed] = nextList.splice(removeIdx, 1);
        if (removed) {
          clearTimer(removed.id);
        }
      }

      toastsRef.current = nextList;
      setToasts(nextList);
      scheduleDismiss(id, duration);
      return id;
    },
    [clearTimer, scheduleDismiss]
  );

  useEffect(() => {
    const handleShow = (event) => {
      if (event?.detail) {
        showToast(event.detail);
      }
    };

    const handleDismiss = (event) => {
      if (event?.detail?.id) {
        dismissToast(event.detail.id);
      }
    };

    window.addEventListener(TOAST_SHOW_EVENT, handleShow);
    window.addEventListener(TOAST_DISMISS_EVENT, handleDismiss);
    return () => {
      window.removeEventListener(TOAST_SHOW_EVENT, handleShow);
      window.removeEventListener(TOAST_DISMISS_EVENT, handleDismiss);
    };
  }, [dismissToast, showToast]);

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      for (const timerId of activeTimers.values()) {
        window.clearTimeout(timerId);
      }
      activeTimers.clear();
    };
  }, []);

  const toast = useMemo(
    () => ({
      success: (message, options) =>
        showToast({ ...options, type: 'success', message }),
      error: (message, options) =>
        showToast({ ...options, type: 'error', message }),
      warning: (message, options) =>
        showToast({ ...options, type: 'warning', message }),
      info: (message, options) =>
        showToast({ ...options, type: 'info', message }),
      apiError: (error, fallback = 'Something went wrong', options) => {
        if (error?.isSessionExpired) {
          return null;
        }
        const message = getApiErrorMessage(error, fallback);
        return showToast({ ...options, type: 'error', message });
      },
    }),
    [showToast]
  );

  const value = useMemo(
    () => ({
      toasts,
      toast,
      showToast,
      dismissToast,
      clearToasts,
    }),
    [toasts, toast, showToast, dismissToast, clearToasts]
  );

  return (
    <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside ToastProvider');
  }
  return ctx;
}
