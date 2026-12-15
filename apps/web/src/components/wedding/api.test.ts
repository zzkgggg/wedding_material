import { describe, it, expect } from 'vitest';
import { markdown, status, type Point, type Settings, type Run } from './api';
describe('interview browser contract', () => {
  it('previews the live edited tree in sibling order with its source trail', () => {
    const point: Point = {
      id: 'root',
      title: '根',
      content: '',
      order: 0,
      type: 'root',
      gap: '',
      inference: '',
      condition: '',
      purpose: '',
      priority: 'high',
      origin: 'human',
      parentId: null,
      stopCondition: '',
      evidenceIds: [],
    };
    const text = markdown('测试', {
      tree: [
        point,
        {
          ...point,
          id: 'b',
          parentId: 'root',
          order: 1,
          type: 'followup',
          title: '如果下雨',
          condition: '提到天气',
        },
        {
          ...point,
          id: 'a',
          parentId: 'root',
          type: 'question',
          title: '改写后',
          evidenceIds: ['A'],
        },
      ],
      evidence: [
        {
          id: 'A',
          q: '02.01',
          label: 'A · Q02.01',
          text: '旅行',
          kind: 'fact',
          surveyId: 's',
          revision: 'r',
        },
      ],
    });
    expect(text.indexOf('改写后')).toBeLessThan(text.indexOf('如果下雨'));
    expect(text).toContain('旅行（A · Q02.01）');
    expect(text).toContain('提到天气');
  });
  it('distinguishes an offline Mac from an unavailable inbox', () => {
    const settings = { online: true, codexOnline: false } as Settings;
    expect(status({ state: 'QUEUED', provider: { kind: 'codex' } } as Run, settings)).toBe(
      '等待计算节点',
    );
    expect(status({ state: 'RUNNING', stage: '更新问卷' } as Run, settings)).toBe('更新问卷');
  });
});
