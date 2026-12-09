/**
 * WebTV 网页电视分组（第 3 批 卡 19）：电视台官网公开直播的 HLS
 * 直链清单，与 m3u 订阅直播互补。按方法重写（参考 Plus 的
 * web-live 清单思路，见 NOTICE），清单为本站自维护。
 *
 * 入选口径（源普查，2026-12-09 本沙箱境外出口实测）：只收能直接
 * 拿到 HLS 且实测 200 返回有效播放列表的台；只能 iframe 内嵌的
 * 官网直播页一律只登记不并入（iPad 跨域/广告体验差，PLAN 定版）。
 * 注意：本轮普查是境外视角，国内家宽视角待复核（测源定版口径）；
 * 所收均为国际台全球 CDN，地区限制风险低。
 * 未过关候选（未并入）：NHK World、CGTN、France 24、Sky News、
 * Al Jazeera（本沙箱出口连接失败/超时，未定性）、ABC News AU
 * （403 地区限制）、NASA TV（地址带轮换令牌、不稳定）。
 */

import { detectLiveFormat, LiveGroup } from './live';

const WEBTV_CHANNELS: { name: string; url: string; logo: string }[] = [
  {
    name: 'DW English',
    url: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
    logo: '',
  },
  {
    name: 'Arirang TV',
    url: 'https://amdlive-ch01-ctnd-com.akamaized.net/arirang_1ch/smil:arirang_1ch.smil/playlist.m3u8',
    logo: '',
  },
  {
    name: 'CNA',
    url: 'https://d2e1asnsl7br7b.cloudfront.net/7782e205e72f43aeb4a48ec97f66ebbe/index.m3u8',
    logo: '',
  },
  {
    name: 'Red Bull TV',
    url: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
    logo: '',
  },
];

export function getWebTVGroup(): LiveGroup {
  return {
    name: 'WebTV',
    channels: WEBTV_CHANNELS.map((c) => ({
      name: c.name,
      logo: c.logo,
      group: 'WebTV',
      url: c.url,
      format: detectLiveFormat(c.url),
    })),
  };
}
