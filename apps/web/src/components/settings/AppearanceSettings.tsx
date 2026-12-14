import { IconCheck, IconMoon, IconSun } from '@tabler/icons-react';
import { t } from '../../i18n';
import { useTheme, type ThemeMode } from '../../lib/theme';
import styles from './AppearanceSettings.module.css';

interface ThemeOption {
  id: ThemeMode;
  label: string;
  badge?: string;
  description: string;
}

export function AppearanceSettings() {
  const [theme, setTheme] = useTheme();

  const options: readonly ThemeOption[] = [
    {
      id: 'dark',
      label: t('深色（Dark）'),
      badge: t('默认'),
      description: t('低眩光深石墨界面，突出素材色彩与光影细节。'),
    },
    {
      id: 'light',
      label: t('浅色（Light）'),
      description: t('明亮中性画廊底色，适合日间浏览与方案对照。'),
    },
  ];

  return (
    <section className={styles.page} data-testid="appearance-settings" aria-label={t('背景')}>
      <header className={styles.header}>
        <h1>{t('背景')}</h1>
        <p>{t('切换网页界面的浅色或深色背景，设置会保存在当前浏览器并立即生效。')}</p>
      </header>

      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2>{t('背景模式')}</h2>
          <p>{t('查看器大图预览仍保留深色底衬，避免影响图片色彩判断。')}</p>
        </div>

        <fieldset className={styles.fieldset}>
          <legend className={styles.visuallyHidden}>{t('背景模式')}</legend>
          <div className={styles.grid}>
            {options.map((option) => {
              const selected = theme === option.id;
              return (
                <label
                  key={option.id}
                  className={`${styles.option} ${selected ? styles.optionSelected : ''}`}
                  data-theme-option={option.id}
                >
                  <input
                    className={styles.radioInput}
                    type="radio"
                    name="appearance-theme"
                    value={option.id}
                    checked={selected}
                    onChange={() => setTheme(option.id)}
                  />
                  <div
                    className={`${styles.preview} ${
                      option.id === 'light' ? styles.previewLight : styles.previewDark
                    }`}
                    aria-hidden="true"
                  >
                    <div className={styles.previewSidebar}>
                      <span className={styles.previewNavActive} />
                      <span className={styles.previewNavItem} />
                      <span className={styles.previewNavItem} />
                    </div>
                    <div className={styles.previewMain}>
                      <div className={styles.previewToolbar}>
                        <span className={styles.previewSearch} />
                        <span className={styles.previewAccent} />
                      </div>
                      <div className={styles.previewCards}>
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  </div>
                  <div className={styles.meta}>
                    <div className={styles.titleRow}>
                      <span className={styles.titleIcon}>
                        {option.id === 'light' ? <IconSun size={15} /> : <IconMoon size={15} />}
                      </span>
                      <strong>{option.label}</strong>
                      {option.badge ? <span className={styles.badge}>{option.badge}</span> : null}
                      <span className={styles.checkMark} aria-hidden="true">
                        {selected ? <IconCheck size={14} /> : null}
                      </span>
                    </div>
                    <p>{option.description}</p>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>
      </div>
    </section>
  );
}
