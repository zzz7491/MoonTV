import {
  assTimeToVtt,
  assToVtt,
  convertSubtitleToVtt,
  detectSubtitleFormat,
  sniffSubtitleFormat,
  srtToVtt,
  stripAssText,
} from './subtitle';

describe('subtitle detect/sniff', () => {
  it('按后缀识别格式', () => {
    expect(detectSubtitleFormat('movie.SRT')).toBe('srt');
    expect(detectSubtitleFormat('https://x.com/a/b.vtt?token=1')).toBe('vtt');
    expect(detectSubtitleFormat('sub.ass')).toBe('ass');
    expect(detectSubtitleFormat('sub.ssa')).toBe('ssa');
    expect(detectSubtitleFormat('sub.sup')).toBe('unknown');
  });

  it('按内容嗅探格式', () => {
    expect(sniffSubtitleFormat('WEBVTT\n\n00:00.000 --> 00:01.000\nhi')).toBe(
      'vtt'
    );
    expect(sniffSubtitleFormat('[Script Info]\nTitle: x')).toBe('ass');
    expect(
      sniffSubtitleFormat('1\n00:00:01,000 --> 00:00:02,000\n你好')
    ).toBe('srt');
    expect(sniffSubtitleFormat('random text')).toBe('unknown');
  });
});

describe('srtToVtt', () => {
  it('转换时间戳并去掉序号行', () => {
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:03,500',
      '你好，世界',
      '',
      '2',
      '00:00:04,000 --> 00:00:05,000',
      '第二句',
      '',
    ].join('\n');
    const vtt = srtToVtt(srt);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:01.000 --> 00:00:03.500');
    expect(vtt).toContain('你好，世界');
    expect(vtt).not.toContain('00:00:01,000');
  });
});

describe('assToVtt', () => {
  it('时间转换', () => {
    expect(assTimeToVtt('0:01:02.34')).toBe('00:01:02.340');
    expect(assTimeToVtt('1:02:03.4')).toBe('01:02:03.400');
    expect(assTimeToVtt('bad')).toBeNull();
  });

  it('剥离覆盖标签', () => {
    expect(stripAssText('{\\pos(10,20)}你好\\N世界{\\fad(1,2)}')).toBe(
      '你好\n世界'
    );
  });

  it('解析 Dialogue 行（Text 含逗号）', () => {
    const ass = [
      '[Script Info]',
      'Title: test',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,你好，世界',
      'Comment: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,注释不收',
    ].join('\n');
    const vtt = assToVtt(ass);
    expect(vtt).toContain('00:00:01.000 --> 00:00:03.500');
    expect(vtt).toContain('你好，世界');
    expect(vtt).not.toContain('注释不收');
  });
});

describe('convertSubtitleToVtt', () => {
  it('vtt 透传、未知格式抛错', () => {
    const vtt = 'WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n';
    expect(convertSubtitleToVtt(vtt)).toBe(vtt);
    expect(() => convertSubtitleToVtt('not a subtitle')).toThrow();
  });
});
