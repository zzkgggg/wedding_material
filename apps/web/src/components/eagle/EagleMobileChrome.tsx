import type { ReactNode } from 'react';
import { IconPhoto, IconTags, IconMenu2, IconSearch, IconX } from '@tabler/icons-react';
import { t } from '../../i18n';
import styles from './EagleMobileChrome.module.css';
export type MobileDestination = 'timeline' | 'tags' | 'tasks' | 'more';
/** Phone presentation only: destinations still select the shared workspace views. */
export function EagleMobileChrome({
  searchOpen,
  onSearch,
  tools,
  children,
}: {
  searchOpen: boolean;
  onSearch: () => void;
  tools: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className={styles.header}>{tools}</header>
      {children}
      <div className={styles.dock}>
        <div className={styles.bottom}>
          <button
            className={styles.search}
            type="button"
            aria-label={searchOpen ? t('关闭搜索') : t('搜索')}
            aria-expanded={searchOpen}
            onClick={onSearch}
          >
            {searchOpen ? <IconX size={21} /> : <IconSearch size={21} />}
          </button>
        </div>
      </div>
    </>
  );
}

/** The same scoped destinations live inside the actions dropdown. */
export function EagleMobileNavigation({
  active,
  onNavigate,
}: {
  active: MobileDestination;
  onNavigate: (destination: MobileDestination) => void;
}) {
  const destinations: { key: MobileDestination; label: string; icon: typeof IconPhoto }[] = [
    { key: 'timeline', label: t('素材'), icon: IconPhoto },
    { key: 'tags', label: t('标签'), icon: IconTags },
    { key: 'tasks', label: t('任务中心'), icon: IconMenu2 },
    { key: 'more', label: t('更多'), icon: IconMenu2 },
  ];
  return (
    <nav data-dismiss-tools className={styles.destinations} aria-label={t('主导航')}>
      {destinations.map(({ key, label, icon: Icon }) => (
        <button
          type="button"
          key={key}
          aria-current={active === key ? 'page' : undefined}
          onClick={() => onNavigate(key)}
        >
          <Icon size={25} stroke={1.7} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
