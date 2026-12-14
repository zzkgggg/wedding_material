import {
  IconArrowLeft,
  IconClipboardList,
  IconPalette,
  IconPhoto,
  IconSparkles,
} from '@tabler/icons-react';
import { t } from '../../i18n';
import styles from './WeddingAgentPlaceholderPage.module.css';

export function WeddingAgentPlaceholderPage({
  onBackHome,
  onOpenLibrary,
}: {
  onBackHome: () => void;
  onOpenLibrary: () => void;
}) {
  return (
    <main className={styles.page} data-testid="wedding-agent-page">
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <span className={styles.badge}>
              <IconSparkles size={14} aria-hidden="true" />
              {t('专项开发中')}
            </span>
            <h1>{t('婚策创意 Agent')}</h1>
            <p>
              {t(
                '当前已完成一湾工作室主页与路由框架，下一步将专项建设婚策 Agent 工作区，完整打通以下两大核心能力。',
              )}
            </p>
          </div>
          <div className={styles.actions}>
            <button type="button" className="quiet-button" onClick={onBackHome}>
              <IconArrowLeft size={15} aria-hidden="true" />
              {t('返回主页')}
            </button>
            <button type="button" className="primary-button" onClick={onOpenLibrary}>
              <IconPhoto size={15} aria-hidden="true" />
              {t('前往灵感素材库')}
            </button>
          </div>
        </header>

        <section className={styles.roadmapGrid} aria-label={t('婚策 Agent 核心能力')}>
          <article className={styles.card}>
            <div className={styles.cardHeading}>
              <span className={styles.iconWrap} aria-hidden="true">
                <IconClipboardList size={18} />
              </span>
              <div>
                <span className={styles.stepLabel}>STEP 01</span>
                <h2>{t('根据问卷生成访谈大纲')}</h2>
              </div>
            </div>
            <p>
              {t(
                '录入或导入新人前期问卷后，Agent 自动提炼新人的审美偏好、色系倾向、预算边界与潜在亮点，输出结构化的面对面采访提纲，帮助策划师高效深挖新人爱情故事。',
              )}
            </p>
          </article>

          <article className={styles.card}>
            <div className={styles.cardHeading}>
              <span className={styles.iconWrap} aria-hidden="true">
                <IconPalette size={18} />
              </span>
              <div>
                <span className={styles.stepLabel}>STEP 02</span>
                <h2>{t('结合访谈与问卷生成落地元素设计图')}</h2>
              </div>
            </div>
            <p>
              {t(
                '汇总面对面访谈内容与前期问卷信息，联动一湾工作室素材库中的真实花艺、灯光、器皿与装置参考，生成可落地的婚礼场地核心元素设计图与搭建说明。',
              )}
            </p>
          </article>
        </section>
      </div>
    </main>
  );
}
