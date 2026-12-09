import { normalizeBangumiCalendar, normalizeBangumiItem } from './bangumi';

describe('normalizeBangumiItem', () => {
  it('归一化 bgm 条目', () => {
    const item = normalizeBangumiItem({
      id: 425998,
      name: 'Some Anime',
      name_cn: '某番',
      air_date: '2026-10-03',
      air_weekday: 6,
      rating: { score: 8.1, total: 123 },
      rank: 42,
      images: { common: 'https://lain.bgm.tv/c.jpg', large: 'https://lain.bgm.tv/l.jpg' },
      summary: '简介',
    });
    expect(item).toMatchObject({
      id: 425998,
      name_cn: '某番',
      rating: 8.1,
      cover: 'https://lain.bgm.tv/c.jpg',
    });
  });

  it('缺 id 返回 null、缺图给空串', () => {
    expect(normalizeBangumiItem({ name: 'x' })).toBeNull();
    expect(normalizeBangumiItem({ id: 1 })?.cover).toBe('');
  });
});

describe('normalizeBangumiCalendar', () => {
  it('按星期排序并过滤坏条目', () => {
    const days = normalizeBangumiCalendar([
      { weekday: { id: 7 }, items: [{ id: 2, name: 'B' }] },
      { weekday: { id: 1 }, items: [{ id: 1, name: 'A' }, { name: 'bad' }] },
      { weekday: {}, items: [] },
    ]);
    expect(days.map((d) => d.weekday)).toEqual([1, 7]);
    expect(days[0].items).toHaveLength(1);
  });

  it('非数组输入返回空', () => {
    expect(normalizeBangumiCalendar(null)).toEqual([]);
    expect(normalizeBangumiCalendar({})).toEqual([]);
  });
});
