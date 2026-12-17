import { z } from 'zod';
import type { Answer } from './domain';

export const consent = z.strictObject({
  surveyId: z.uuid(),
  revision: z.string(),
  group: z.string(),
  ai: z.boolean(),
  common: z.boolean(),
  design: z.boolean(),
  display: z.boolean(),
});
export type Consent = z.infer<typeof consent>;
export function classify(rows: Answer[]) {
  const map = new Map<string, Answer[]>();
  for (const a of rows) {
    const key = a.q === '05.03' ? a.q + ' ' + (/^素材\d+(?= · |$)/.exec(a.label)?.[0] ?? '') : a.q;
    const list = map.get(key) ?? [];
    list.push(a);
    map.set(key, list);
  }
  return Array.from(map, ([group, answers]) => {
    const { q, title } = answers[0]!;
    const grants = answers.filter((a) => a.label.endsWith('分享权限'));
    const grant = grants[0]?.text;
    const denied =
      answers.some((a) =>
        /未授权|暂时没想好|我想保密|请保密|禁止.{0,4}(AI|分析)|拒答|不允许.{0,4}(分析|分享)/i.test(
          a.text,
        ),
      ) ||
      ((q === '05.03' || grants.length > 0) &&
        (group === '05.03 ' ||
          grants.length !== 1 ||
          !['可以作为设计灵感', '可以考虑在婚礼展示', '仅供策划师了解'].includes(grant!)));
    const privateOnly =
      ['01.02', '06.03'].includes(q) ||
      answers.some((a) => a.title.includes('仅供策划师') || /仅供策划师|不公开/.test(a.text));
    return {
      group,
      title,
      answers,
      denied,
      privateOnly,
      canDisplay: !privateOnly && (!grant || grant === '可以考虑在婚礼展示'),
    };
  });
}
export function restrict(
  c: Consent,
  g: Pick<ReturnType<typeof classify>[number], 'privateOnly' | 'denied' | 'canDisplay'>,
) {
  const ai = c.ai && !g.denied;
  return {
    ...c,
    ai,
    common: ai && c.common && !g.privateOnly,
    design: !g.denied && c.design && !g.privateOnly,
    display: !g.denied && c.display && g.canDisplay,
  };
}
