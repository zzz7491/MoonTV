import { parseAiPicks, scoreCandidates, SeedInfo } from './ai-recommend';
import { SearchResult } from './types';

function mk(partial: Partial<SearchResult>): SearchResult {
  return {
    id: '1',
    title: '未命名',
    poster: '',
    episodes: [],
    source: 's1',
    source_name: '源1',
    year: '2024',
    ...partial,
  };
}

describe('scoreCandidates', () => {
  const seeds: SeedInfo[] = [
    { title: '种子剧', genres: ['悬疑', '犯罪'], typeName: '电视剧' },
  ];

  it('同题材排前、排除已看', () => {
    const items = scoreCandidates(
      seeds,
      [
        mk({ title: '同类悬疑剧', class: '悬疑,惊悚', type_name: '电视剧' }),
        mk({ title: '无关喜剧片', class: '喜剧', type_name: '电影' }),
        mk({ title: '种子剧', class: '悬疑', type_name: '电视剧' }),
      ],
      new Set(['种子剧'.toLowerCase()])
    );
    expect(items.map((i) => i.title)).toEqual(['同类悬疑剧', '无关喜剧片']);
  });

  it('去重同名条目', () => {
    const items = scoreCandidates(
      seeds,
      [mk({ title: '重复片' }), mk({ title: '重复片', source: 's2' })],
      new Set()
    );
    expect(items).toHaveLength(1);
  });
});

describe('parseAiPicks', () => {
  it('能从带代码块的回复里抽出数组', () => {
    const picks = parseAiPicks(
      '好的：\n```json\n[{"title":"甲","reason":"对味"}]\n```'
    );
    expect(picks).toEqual([{ title: '甲', reason: '对味' }]);
  });

  it('坏回复返回空数组', () => {
    expect(parseAiPicks('没有 json')).toEqual([]);
    expect(parseAiPicks('[{"x":1}]')).toEqual([]);
  });
});
