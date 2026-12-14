import { WorkspaceRefresh } from './lib/useWorkspaceRefresh';
import { AsyncViewBoundary } from './components/AsyncViewBoundary';
import { useQueryClient } from '@tanstack/react-query';
import { t } from './i18n';
import { lazy, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { IconArrowRight } from '@tabler/icons-react';
import sekerGalleryLogo from './assets/seker-gallery-logo.svg';
import { LibraryWorkspaceProvider } from './lib/library-workspace';
import { createPrivacyVisibilityApi } from './lib/privacy-visibility-api';
import { request } from './lib/api-client';
import { ApiError } from './lib/api-error';
import {
  DEFAULT_PRIVACY_VISIBILITY,
  type PrivacyVisibilityState,
} from './lib/privacy-visibility-api';
import {
  navigateStudio,
  useStudioRoute,
  type LibraryEntryTarget,
  type StudioRoute,
} from './lib/studio-router';
import { StudioShell } from './components/studio/StudioShell';

const WorkspaceHomePage = lazy(() =>
  import('./components/studio/WorkspaceHomePage').then((module) => ({
    default: module.WorkspaceHomePage,
  })),
);
const WeddingAgentPlaceholderPage = lazy(() =>
  import('./components/studio/WeddingAgentPlaceholderPage').then((module) => ({
    default: module.WeddingAgentPlaceholderPage,
  })),
);
const StudioSettingsPage = lazy(() =>
  import('./components/studio/StudioSettingsPage').then((module) => ({
    default: module.StudioSettingsPage,
  })),
);
const SekerEaglePage = lazy(() =>
  import('./components/eagle/SekerEaglePage').then((module) => ({
    default: module.SekerEaglePage,
  })),
);
const AccountHome = lazy(() =>
  import('./components/account/AccountHome').then((module) => ({ default: module.AccountHome })),
);

export interface User {
  id: string;
  email: string;
  username: string;
  role: 'USER' | 'ADMIN';
}

export function App() {
  const queryClient = useQueryClient();
  const route = useStudioRoute();
  const [libraryEntry, setLibraryEntry] = useState<{
    view: LibraryEntryTarget;
    token: number;
  } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [connectionUnavailable, setConnectionUnavailable] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine !== false);
  const [reconnectDelay, setReconnectDelay] = useState(5000);
  const checkInFlight = useRef(false);
  const sessionEpoch = useRef(0);
  const mounted = useRef(false);
  const [privacyVisibility, setPrivacyVisibility] = useState<PrivacyVisibilityState>(
    DEFAULT_PRIVACY_VISIBILITY,
  );
  const [privacyRulesRevision, setPrivacyRulesRevision] = useState(0);
  const privacyVisibilityEpoch = useRef(0);
  const sessionOwnerId = user?.id;

  useEffect(() => {
    if (!sessionOwnerId) return;
    return () => {
      queryClient.removeQueries({ queryKey: ['eagle', sessionOwnerId] });
    };
  }, [queryClient, sessionOwnerId]);

  const checkSession = useCallback(async () => {
    if (navigator.onLine === false) {
      setConnectionUnavailable(true);
      setLoading(false);
      return;
    }
    if (checkInFlight.current) return;
    checkInFlight.current = true;
    const epoch = sessionEpoch.current;
    setCheckingConnection(true);
    try {
      const { user: current } = await request<{ user: User }>('/api/auth/me');
      if (mounted.current && epoch === sessionEpoch.current) {
        setUser((previous) =>
          previous?.id === current.id &&
          previous.email === current.email &&
          previous.username === current.username &&
          previous.role === current.role
            ? previous
            : current,
        );
        setConnectionUnavailable(false);
        setReconnectDelay(5000);
      }
    } catch (cause) {
      if (mounted.current && epoch === sessionEpoch.current) {
        if (
          cause instanceof ApiError &&
          (cause.status === 401 || (cause.status === 403 && cause.code !== 'ORIGIN_REJECTED'))
        ) {
          void queryClient.cancelQueries();
          queryClient.clear();
          setUser(null);
          setConnectionUnavailable(false);
        } else {
          setConnectionUnavailable(true);
          setReconnectDelay((current) => Math.min(60_000, current * 2));
        }
      }
    } finally {
      checkInFlight.current = false;
      if (mounted.current && epoch === sessionEpoch.current) {
        setLoading(false);
        setCheckingConnection(false);
      }
    }
  }, [queryClient]);

  useEffect(() => {
    mounted.current = true;
    void checkSession();
    return () => {
      mounted.current = false;
    };
  }, [checkSession]);

  useEffect(() => {
    const timer =
      isOnline && (connectionUnavailable || user)
        ? window.setInterval(
            () => {
              if (document.visibilityState !== 'hidden') void checkSession();
            },
            connectionUnavailable ? reconnectDelay : 60000,
          )
        : null;
    const onOnline = () => {
      setIsOnline(true);
      void checkSession();
    };
    const onVisible = () => {
      if (
        navigator.onLine &&
        document.visibilityState !== 'hidden' &&
        (user || connectionUnavailable)
      )
        void checkSession();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    const onOffline = () => {
      setIsOnline(false);
      setConnectionUnavailable(true);
    };
    window.addEventListener('offline', onOffline);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [checkSession, connectionUnavailable, user, isOnline, reconnectDelay]);

  useEffect(() => {
    if (!user) {
      setPrivacyVisibility(DEFAULT_PRIVACY_VISIBILITY);
      return;
    }
    let active = true;
    const epoch = privacyVisibilityEpoch.current;
    void createPrivacyVisibilityApi('MATERIAL')
      .getPrivacyVisibility()
      .then((value) => {
        if (active && epoch === privacyVisibilityEpoch.current) setPrivacyVisibility(value);
      })
      .catch(() => {
        if (active && epoch === privacyVisibilityEpoch.current)
          setPrivacyVisibility(DEFAULT_PRIVACY_VISIBILITY);
      });
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!privacyVisibility.enabled || !privacyVisibility.expiresAt) return;
    const delay = new Date(privacyVisibility.expiresAt).getTime() - Date.now();
    if (delay <= 0) {
      setPrivacyVisibility((current) => ({ ...current, enabled: false, expiresAt: null }));
      return;
    }
    const timer = window.setTimeout(
      () => setPrivacyVisibility((current) => ({ ...current, enabled: false, expiresAt: null })),
      delay,
    );
    return () => window.clearTimeout(timer);
  }, [privacyVisibility.enabled, privacyVisibility.expiresAt]);

  async function login(event: FormEvent) {
    event.preventDefault();
    sessionEpoch.current++;
    setError('');
    setNotice('');
    try {
      const result = await request<{
        user: User;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setUser(result.user);
      setPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('登录失败'));
    }
  }

  async function logout(noticeAfterLogout = '') {
    sessionEpoch.current++;
    try {
      await request('/api/auth/logout', { method: 'POST', body: '{}' });
    } finally {
      await queryClient.cancelQueries();
      queryClient.clear();
      setUser(null);
      setConnectionUnavailable(false);
      setCheckingConnection(false);
      setPassword('');
      setNotice(noticeAfterLogout);
      navigateStudio('HOME', { replace: true });
    }
  }

  const handleNavigate = useCallback((nextRoute: StudioRoute) => {
    navigateStudio(nextRoute);
  }, []);

  const openLibrary = useCallback((target?: LibraryEntryTarget) => {
    if (target) {
      setLibraryEntry((current) => ({ view: target, token: (current?.token ?? 0) + 1 }));
    }
    navigateStudio('LIBRARY');
  }, []);

  if (loading) {
    return (
      <main className="auth-loading">
        <img src={sekerGalleryLogo} alt="" />
        <span>{t('正在连接一湾工作室…')}</span>
      </main>
    );
  }

  if (connectionUnavailable && !user) {
    return (
      <main className="auth-shell auth-offline-shell">
        <section className="auth-card auth-offline-card" role="status">
          <img src={sekerGalleryLogo} alt="" />
          <h1>{t('无法连接一湾工作室')}</h1>
          <p>{t('正在自动重试，网络恢复后会继续打开工作台。')}</p>
          <button
            className="primary-button"
            type="button"
            disabled={checkingConnection}
            onClick={() => void checkSession()}
          >
            {checkingConnection ? t('正在重试…') : t('立即重试')}
          </button>
        </section>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="auth-shell">
        <section className="auth-intro" aria-label={t('一湾工作室介绍')}>
          <div className="auth-brand">
            <span className="auth-brand-mark">
              <img src={sekerGalleryLogo} alt="" />
            </span>
            <span>{t('一湾工作室')}</span>
          </div>
          <div>
            <p className="auth-eyebrow">YIWAN WEDDING STUDIO</p>
            <h1>{t('从新人故事出发，让婚礼设计落地。')}</h1>
            <p>
              {t(
                '一湾工作室内部创意工作台。沉淀婚礼视觉素材库，结合婚策 Agent 生成访谈大纲与场地元素设计方案。',
              )}
            </p>
          </div>
        </section>
        <form className="auth-card" onSubmit={(event) => void login(event)}>
          <header>
            <p className="auth-eyebrow">{t('欢迎回来')}</p>
            <h2>{t('登录一湾工作室')}</h2>
            <p>{t('使用你的一湾工作室账号继续。')}</p>
          </header>
          <label>
            {' ' + t('邮箱') + ' '}
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              autoFocus
              required
            />
          </label>
          <label>
            {' ' + t('密码') + ' '}
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              placeholder={t('输入密码')}
              required
            />
          </label>
          {notice ? <p className="auth-success">{notice}</p> : null}
          {error ? <p className="auth-error">{error}</p> : null}
          <button className="primary-button" type="submit">
            {' ' + t('登录') + ' '}
            <IconArrowRight size={17} />
          </button>
        </form>
      </main>
    );
  }

  const accountView = (
    <AsyncViewBoundary>
      <AccountHome
        user={user}
        onUserUpdated={(updated) => setUser(updated)}
        onPasswordChanged={() => logout(t('密码已修改，请使用新密码重新登录。'))}
        onLogout={() => void logout()}
        privacyVisibility={privacyVisibility}
        onPrivacyVisibilityChange={(value) => {
          privacyVisibilityEpoch.current++;
          setPrivacyVisibility(value);
        }}
        onPrivacyRulesChange={() => setPrivacyRulesRevision((revision) => revision + 1)}
      />
    </AsyncViewBoundary>
  );

  return (
    <>
      {connectionUnavailable && (
        <aside role="status" className="workspace-connection-status">
          <strong>{t('无法连接一湾工作室')}</strong>
          <span>{t('正在自动重试，网络恢复后会继续打开工作台。')}</span>
          <button type="button" disabled={checkingConnection} onClick={() => void checkSession()}>
            {checkingConnection ? t('正在重试…') : t('立即重试')}
          </button>
        </aside>
      )}
      <WorkspaceRefresh ownerId={user.id} includePrivate={privacyVisibility.enabled} />
      <LibraryWorkspaceProvider
        key={user.id}
        libraryMode="MATERIAL"
        ownerId={user.id}
        userRole={user.role}
        includePrivate={privacyVisibility.enabled}
      >
        <StudioShell
          activeRoute={route}
          username={user.username || user.email}
          onNavigate={handleNavigate}
          onLogout={() => void logout()}
        >
          {route === 'HOME' ? (
            <AsyncViewBoundary>
              <WorkspaceHomePage
                username={user.username || user.email}
                onOpenLibrary={openLibrary}
                onOpenAgent={() => handleNavigate('AGENT')}
              />
            </AsyncViewBoundary>
          ) : route === 'AGENT' ? (
            <AsyncViewBoundary>
              <WeddingAgentPlaceholderPage
                onBackHome={() => handleNavigate('HOME')}
                onOpenLibrary={() => openLibrary('ACTIVE')}
              />
            </AsyncViewBoundary>
          ) : route === 'SETTINGS' ? (
            <AsyncViewBoundary>
              <StudioSettingsPage accountView={accountView} />
            </AsyncViewBoundary>
          ) : (
            <div className="standalone-eagle-shell">
              <AsyncViewBoundary>
                <SekerEaglePage
                  accountSummary={{
                    email: user.email,
                    username: user.username,
                    onLogout: () => void logout(),
                  }}
                  ownerId={user.id}
                  canManageProcessing={user.role === 'ADMIN'}
                  privacyVisibility={privacyVisibility}
                  privacyRulesRevision={privacyRulesRevision}
                  onPrivacyRulesChange={() => setPrivacyRulesRevision((revision) => revision + 1)}
                  entryTarget={libraryEntry}
                  accountView={accountView}
                />
              </AsyncViewBoundary>
            </div>
          )}
        </StudioShell>
      </LibraryWorkspaceProvider>
    </>
  );
}
