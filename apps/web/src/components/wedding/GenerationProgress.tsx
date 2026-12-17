import { useEffect, useState } from 'react';
import { IconCheck, IconLoader2 } from '@tabler/icons-react';
import { t } from '../../i18n';
import { active, status, type Run, type Settings } from './api';

// V2 publishes its tree atomically. Only the worker's stage is public before then.
const phases = [
  { name: t('核对问卷与图片'), matches: /^(读取资料|已核对问卷|分析图片|整理内部提示)/ },
  { name: t('分析双方与故事'), matches: /^分析 · / },
  { name: t('整理洞察报告'), matches: /^综合证据/ },
  { name: t('规划访谈路线'), matches: /^(判断深度|核对未覆盖|合并故事)/ },
  { name: t('编写主问题和追问'), matches: /^编写主问题/ },
  { name: t('审核访谈稿'), matches: /^(审核来源|重新核对提问边界)/ },
];
export function generating(run?: Run): run is Run & { kind: 'GENERATE'; workflow: 'interview-v2' } {
  return active(run) && run?.kind === 'GENERATE' && run.workflow === 'interview-v2';
}
export function phaseNumber(run: Run) {
  return run.state === 'RUNNING' ? phases.findIndex((p) => p.matches.test(run.stage)) + 1 : 0;
}
export function phaseLabel(run: Run) {
  const n = phaseNumber(run);
  return n ? n + '/' + phases.length : '';
}
function Elapsed({ run }: { run: Run }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(run.createdAt)) / 1000));
  return (
    <small className="yw-elapsed">
      {t('已用时')} {String(Math.floor(seconds / 60)).padStart(2, '0')}:
      {String(seconds % 60).padStart(2, '0')}
    </small>
  );
}
export function GenerationProgress({
  run,
  settings,
  compact,
  reconnecting,
}: {
  run: Run;
  settings: Settings;
  compact: boolean;
  reconnecting: boolean;
}) {
  const current = phaseNumber(run);
  const label = reconnecting ? t('正在重新连接，进度暂未更新') : status(run, settings);
  const header = (
    <div className="yw-running-head">
      <IconLoader2 size={18} className="yw-spin" aria-hidden />
      <strong role="status">
        {t('生成访谈大纲')} {phaseLabel(run)}
      </strong>
      <Elapsed run={run} />
    </div>
  );
  const stage = (
    <div className="yw-stage-current" role="status">
      {label}
    </div>
  );
  if (compact)
    return (
      <div className="yw-progress">
        {header}
        {stage}
      </div>
    );
  return (
    <div className="yw-generating">
      <section>
        {header}
        {stage}
        <ol>
          {phases.map(({ name }, i) => (
            <li
              key={name}
              className={i + 1 < current ? 'done' : ''}
              aria-current={i + 1 === current ? 'step' : undefined}
            >
              <span>{i + 1 < current ? <IconCheck size={15} /> : i + 1}</span>
              {name}
            </li>
          ))}
        </ol>
        <p>{t('可离开此页，后台会继续生成。审核完成后，洞察报告和访谈稿会自动显示。')}</p>
      </section>
    </div>
  );
}
