import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { AUTH_EXPIRED_EVENT, TOKEN_STORAGE_KEY } from '../api/client.js';
import { authApi } from '../api/endpoints.js';
import { emitToastDismiss } from '../utils/toastEvents.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  );

  const loadSession = useCallback(async () => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await authApi.me();
      setUser(data.user || null);
    } catch {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      return undefined;
    }

    let active = true;
    authApi
      .me()
      .then((data) => {
        if (active) setUser(data.user || null);
      })
      .catch(() => {
        if (active) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleAuthExpired = () => {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      setUser(null);
      setLoading(false);
    };

    const handleStorageChange = (event) => {
      if (event.key !== null && event.key !== TOKEN_STORAGE_KEY) {
        return;
      }
      if (!event.newValue) {
        setUser(null);
        setLoading(false);
        return;
      }
      loadSession();
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [loadSession]);

  const establishSession = useCallback((authResult) => {
    if (authResult?.accessToken) {
      localStorage.setItem(TOKEN_STORAGE_KEY, authResult.accessToken);
    }
    emitToastDismiss('auth-expired');
    setUser(authResult?.user || null);
  }, []);

  const logout = useCallback(async () => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setUser(null);
    try {
      await authApi.logout(token);
    } catch {
      // Ignore network/expired token errors on logout
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      establishSession,
      logout,
      refreshSession: loadSession,
    }),
    [user, loading, establishSession, logout, loadSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
