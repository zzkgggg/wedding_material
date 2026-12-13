import {
  IconSettings,
  IconLogout,
  IconChevronRight,
  IconUser,
  IconServer,
} from '@tabler/icons-react';
import { t } from '../../i18n';
import styles from './EagleMobileMore.module.css';
export function EagleMobileMore({
  email,
  origin,
  onSettings,
  onLogout,
}: {
  email: string;
  origin: string;
  onSettings: () => void;
  onLogout: () => void;
}) {
  const row = (title: string, Icon: typeof IconUser) => (
    <>
      <Icon size={23} />
      <span>{title}</span>
      <IconChevronRight size={19} />
    </>
  );
  return (
    <section className={styles.more} aria-label={t('更多')}>
      <div className={styles.identity}>
        <IconUser size={32} />
        <div>
          <strong>{email}</strong>
          <span>
            <IconServer size={14} />
            {origin}
          </span>
        </div>
      </div>
      <div className={styles.actions}>
        <button type="button" onClick={onSettings}>
          {row(t('设置'), IconSettings)}
        </button>
        <button type="button" onClick={onLogout}>
          {row(t('退出'), IconLogout)}
        </button>
      </div>
    </section>
  );
}
