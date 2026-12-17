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
// A refusal of AI processing takes precedence over a planner-only or non-public preference.
const refusal =
  /未授权|暂时没想好|我想保密|请保密|拒答|(?:不(?:想|希望|愿意|允许|同意|要|能|可)?|禁止|请勿|拒绝|勿)[^，。；、,;\n]{0,8}(?:\bAI\b|人工智能|模型|分析)|不允许.{0,4}分享/i;
const internal =
  /仅供策划师|(?:不(?:想|希望|愿意|允许|同意|要|能|可)?|禁止|请勿|拒绝|勿)[^，。；、,;\n]{0,8}(?:公开|展示|呈现|对外)/;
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
      answers.some((a) => refusal.test(a.text)) ||
      ((q === '05.03' || grants.length > 0) &&
        (group === '05.03 ' ||
          grants.length !== 1 ||
          !['可以作为设计灵感', '可以考虑在婚礼展示', '仅供策划师了解'].includes(grant!)));
    const privateOnly =
      ['01.02', '06.03'].includes(q) ||
      answers.some((a) => a.title.includes('仅供策划师') || internal.test(a.text));
    return {
      group,
      title,
      answers,
      denied,
      privateOnly,
    };
  });
}
export function restrict(
  c: Consent,
  g: Pick<ReturnType<typeof classify>[number], 'privateOnly' | 'denied'>,
) {
  const ai = c.ai && !g.denied;
  return {
    ...c,
    ai,
    common: ai && c.common && !g.privateOnly,
    // Preserve the legacy wire format without granting downstream uses.
    design: false,
    display: false,
  };
}
