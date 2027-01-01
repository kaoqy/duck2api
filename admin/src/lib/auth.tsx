import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, errorMessage, UNAUTHORIZED_EVENT } from '@/lib/api';

export interface AuthState {
  status: 'loading' | 'ready' | 'error';
  authed: boolean;
  needsSetup: boolean;
  version: string;
  error: string | null;
}

interface AuthContextValue extends AuthState {
  refresh: () => Promise<void>;
  markAuthed: (authed: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: 'loading',
    authed: false,
    needsSetup: false,
    version: '',
    error: null,
  });

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    try {
      const b = await api.bootstrap();
      setState({
        status: 'ready',
        authed: Boolean(b.authed),
        needsSetup: Boolean(b.needsSetup),
        version: b.version ?? '',
        error: null,
      });
    } catch (err) {
      // 502 / 网络异常时不要直接当未登录处理，否则用户会误以为需要重新登录
      setState((prev) => ({
        ...prev,
        status: 'error',
        authed: false,
        error: errorMessage(err),
      }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => {
      setState((prev) => (prev.authed ? { ...prev, authed: false } : prev));
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const markAuthed = useCallback((authed: boolean) => {
    setState((prev) => ({
      ...prev,
      authed,
      status: 'ready',
      error: null,
      needsSetup: authed ? false : prev.needsSetup,
    }));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, refresh, markAuthed }),
    [state, refresh, markAuthed],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return ctx;
}
