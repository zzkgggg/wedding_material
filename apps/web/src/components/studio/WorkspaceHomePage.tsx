import {
  IconArrowRight,
  IconChecklist,
  IconClipboardList,
  IconFolder,
  IconPalette,
  IconPhoto,
  IconSparkles,
  IconTags,
} from '@tabler/icons-react';
import { t } from '../../i18n';
import type { LibraryEntryTarget } from '../../lib/studio-router';
import styles from './WorkspaceHomePage.module.css';

export interface WorkspaceHomePageProps {
  username: string;
  onOpenLibrary: (target?: LibraryEntryTarget) => void;
  onOpenAgent: () => void;
}

export function WorkspaceHomePage({
  username,
  onOpenLibrary,
  onOpenAgent,
}: WorkspaceHomePageProps) {
  const pipelineStages = [
    { step: '01', title: t('前期问卷'), detail: t('收集新人喜好、预算与禁忌') },
    { step: '02', title: t('访谈大纲'), detail: t('由 Agent 生成面对面采访提纲') },
    { step: '03', title: t('深度访谈'), detail: t('记录爱情故事与仪式情感锚点') },
    { step: '04', title: t('元素设计图'), detail: t('结合素材库生成场地落地效果图') },
  ];

  return (
    <main className={styles.page} data-testid="workspace-home-page">
      <div className={styles.container}>
        <section className={styles.hero} aria-label={t('工作台概览')}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>YIWAN WEDDING STUDIO</p>
            <h1>{t('欢迎回来，{{value1}}', { value1: username })}</h1>
            <p className={styles.subtitle}>
              {t('从新人故事出发，结合一湾工作室美学素材库，高效推进婚礼场地策划与元素落地。')}
            </p>
          </div>
          <div className={styles.heroActions}>
            <button type="button" className="primary-button" onClick={onOpenAgent}>
              <IconSparkles size={16} aria-hidden="true" />
              {t('进入婚策 Agent')}
            </button>
            <button type="button" className="quiet-button" onClick={() => onOpenLibrary('ACTIVE')}>
              <IconPhoto size={16} aria-hidden="true" />
              {t('打开灵感素材库')}
            </button>
          </div>
        </section>

        <section className={styles.portalGrid} aria-label={t('核心工作区')}>
          <article className={styles.portalCard}>
            <div className={styles.cardHeader}>
              <span className={styles.cardIndex}>01 · ASSET LIBRARY</span>
              <span className={styles.cardIcon} aria-hidden="true">
                <IconPhoto size={18} />
              </span>
            </div>
            <div className={styles.cardBody}>
              <h2>{t('灵感素材库')}</h2>
              <p>
                {t(
                  '公司共享的婚礼现场、花艺、灯光、器皿、材质与色板参考库，支持按颜色、语义与智能文件夹快速检索。',
                )}
              </p>
              <div className={styles.featureList}>
                <button
                  type="button"
                  className={styles.featureItem}
                  onClick={() => onOpenLibrary('ACTIVE')}
                >
                  <span className={styles.featureIcon} aria-hidden="true">
                    <IconFolder size={15} />
                  </span>
                  <span className={styles.featureText}>
                    <strong>{t('全部素材与智能文件夹')}</strong>
                    <small>{t('按风格、色系、评分与语义条件组合浏览')}</small>
                  </span>
                  <IconArrowRight size={14} className={styles.featureArrow} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.featureItem}
                  onClick={() => onOpenLibrary('MANUAL_TAGS')}
                >
                  <span className={styles.featureIcon} aria-hidden="true">
                    <IconTags size={15} />
                  </span>
                  <span className={styles.featureText}>
                    <strong>{t('人工标签与分类体系')}</strong>
                    <small>{t('维护花材、风格、场地类型与材质标签分组')}</small>
                  </span>
                  <IconArrowRight size={14} className={styles.featureArrow} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className={styles.cardFooter}>
              <div className={styles.quickLinks}>
                <button
                  type="button"
                  className={styles.quickPill}
                  onClick={() => onOpenLibrary('PROCESSING')}
                >
                  <IconChecklist size={13} aria-hidden="true" />
                  {t('任务中心')}
                </button>
              </div>
              <button
                type="button"
                className={styles.cardAction}
                onClick={() => onOpenLibrary('ACTIVE')}
              >
                {t('进入素材库')}
                <IconArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </article>

          <article className={styles.portalCard}>
            <div className={styles.cardHeader}>
              <span className={styles.cardIndex}>02 · WEDDING AGENT</span>
              <span className={styles.cardIcon} aria-hidden="true">
                <IconSparkles size={18} />
              </span>
            </div>
            <div className={styles.cardBody}>
              <h2>{t('婚策创意 Agent')}</h2>
              <p>
                {t(
                  '围绕新人喜好与爱情故事构建策划闭环，辅助前期深度访谈并结合素材库产出可落地的婚礼场地元素设计图。',
                )}
              </p>
              <div className={styles.featureList}>
                <button type="button" className={styles.featureItem} onClick={onOpenAgent}>
                  <span className={styles.featureIcon} aria-hidden="true">
                    <IconClipboardList size={15} />
                  </span>
                  <span className={styles.featureText}>
                    <strong>{t('① 问卷 → 访谈大纲')}</strong>
                    <small>{t('读取新人前期问卷，生成结构化面对面采访提纲')}</small>
                  </span>
                  <IconArrowRight size={14} className={styles.featureArrow} aria-hidden="true" />
                </button>
                <button type="button" className={styles.featureItem} onClick={onOpenAgent}>
                  <span className={styles.featureIcon} aria-hidden="true">
                    <IconPalette size={15} />
                  </span>
                  <span className={styles.featureText}>
                    <strong>{t('② 访谈 + 问卷 → 落地元素设计图')}</strong>
                    <small>{t('综合采访纪要与问卷偏好，生成场地核心元素设计图')}</small>
                  </span>
                  <IconArrowRight size={14} className={styles.featureArrow} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className={styles.cardFooter}>
              <span className={styles.phaseBadge}>{t('专项开发中')}</span>
              <button type="button" className={styles.cardAction} onClick={onOpenAgent}>
                {t('进入婚策 Agent')}
                <IconArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </article>
        </section>

        <section className={styles.projectsSection} aria-labelledby="recent-couple-projects-title">
          <div className={styles.sectionHeader}>
            <div>
              <h2 id="recent-couple-projects-title">{t('近期新人策划案')}</h2>
              <p>{t('按新人项目沉淀问卷、访谈大纲与落地元素设计图，随时接着上次进度继续推进。')}</p>
            </div>
            <button type="button" className="quiet-button" onClick={onOpenAgent}>
              {t('查看 Agent 规划')}
            </button>
          </div>

          <div className={styles.pipelineStrip} aria-label={t('策划流程阶段')}>
            {pipelineStages.map((stage) => (
              <div key={stage.step} className={styles.pipelineStep}>
                <span className={styles.stepCode}>{stage.step}</span>
                <div>
                  <strong>{stage.title}</strong>
                  <small>{stage.detail}</small>
                </div>
              </div>
            ))}
          </div>

          <div className={styles.emptyProjects} role="status">
            <div>
              <strong>{t('还没有进行中的新人策划案')}</strong>
              <p>
                {t(
                  '婚策 Agent 上线后，每对新人的问卷进度、访谈大纲与元素设计图都会集中展示在这里。现在可以先在素材库沉淀婚礼参考素材。',
                )}
              </p>
            </div>
            <div className={styles.emptyActions}>
              <button
                type="button"
                className="quiet-button"
                onClick={() => onOpenLibrary('ACTIVE')}
              >
                {t('去素材库整理参考')}
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
