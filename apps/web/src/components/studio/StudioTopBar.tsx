import {
  IconHome,
  IconLogout,
  IconMoon,
  IconPhoto,
  IconSettings,
  IconSparkles,
  IconSun,
} from '@tabler/icons-react';
import sekerGalleryLogo from '../../assets/seker-gallery-logo.svg';
import { t } from '../../i18n';
import type { StudioRoute } from '../../lib/studio-router';
import { useTheme } from '../../lib/theme';
import styles from './StudioTopBar.module.css';

export interface StudioTopBarProps {
  activeRoute: StudioRoute;
  username: string;
  onNavigate: (route: StudioRoute) => void;
  onLogout: () => void;
}

export function StudioTopBar({ activeRoute, username, onNavigate, onLogout }: StudioTopBarProps) {
  const [theme, setTheme] = useTheme();
  const nextTheme = theme === 'dark' ? 'light' : 'dark';

  const navItems: ReadonlyArray<{
    route: StudioRoute;
    label: string;
    icon: typeof IconHome;
  }> = [
    { route: 'HOME', label: t('主页'), icon: IconHome },
    { route: 'LIBRARY', label: t('素材库'), icon: IconPhoto },
    { route: 'AGENT', label: t('婚策 Agent'), icon: IconSparkles },
  ];

  return (
    <header className={styles.topBar} data-testid="studio-top-bar">
      <div className={styles.inner}>
        <button
          type="button"
          className={styles.brand}
          onClick={() => onNavigate('HOME')}
          aria-label={t('返回一湾工作室主页')}
        >
          <span className={styles.brandMark}>
            <img src={sekerGalleryLogo} alt="" />
          </span>
          <span className={styles.brandName}>{t('一湾工作室')}</span>
        </button>

        <nav className={styles.nav} aria-label={t('工作台导航')}>
          {navItems.map(({ route, label, icon: Icon }) => {
            const active = activeRoute === route;
            return (
              <button
                key={route}
                type="button"
                className={`${styles.navButton} ${active ? styles.navButtonActive : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(route)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.iconAction}
            aria-label={theme === 'dark' ? t('切换到浅色背景') : t('切换到深色背景')}
            title={theme === 'dark' ? t('切换到浅色背景') : t('切换到深色背景')}
            onClick={() => setTheme(nextTheme)}
          >
            {theme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
          </button>
          <button
            type="button"
            className={`${styles.iconAction} ${
              activeRoute === 'SETTINGS' ? styles.iconActionActive : ''
            }`}
            aria-label={t('设置')}
            title={t('设置')}
            aria-current={activeRoute === 'SETTINGS' ? 'page' : undefined}
            onClick={() => onNavigate('SETTINGS')}
          >
            <IconSettings size={16} />
            <span className={styles.actionText}>{t('设置')}</span>
          </button>
          <span className={styles.userBadge} title={username}>
            {username}
          </span>
          <button
            type="button"
            className={styles.iconAction}
            aria-label={t('退出登录')}
            title={t('退出登录')}
            onClick={onLogout}
          >
            <IconLogout size={16} />
            <span className={styles.actionText}>{t('退出登录')}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
