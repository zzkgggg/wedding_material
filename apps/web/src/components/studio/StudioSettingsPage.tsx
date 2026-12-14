import { useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import { AppearanceSettings } from '../settings/AppearanceSettings';
import styles from './StudioSettingsPage.module.css';

type SettingsSection = 'ACCOUNT' | 'APPEARANCE';

export function StudioSettingsPage({ accountView }: { accountView: ReactNode }) {
  const [section, setSection] = useState<SettingsSection>('ACCOUNT');

  const items: ReadonlyArray<{ id: SettingsSection; label: string }> = [
    { id: 'ACCOUNT', label: t('账号') },
    { id: 'APPEARANCE', label: t('背景') },
  ];

  return (
    <main className={styles.page} data-testid="studio-settings-page" aria-label={t('设置')}>
      <aside className={styles.sidebar}>
        <h1>{t('设置')}</h1>
        <nav aria-label={t('设置功能')}>
          {items.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={active ? styles.active : undefined}
                aria-current={active ? 'page' : undefined}
                onClick={() => setSection(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>
      <div className={styles.content}>
        {section === 'ACCOUNT' ? accountView : <AppearanceSettings />}
      </div>
    </main>
  );
}
