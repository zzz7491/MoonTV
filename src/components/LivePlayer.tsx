'use client';

import Artplayer from 'artplayer';
import Hls from 'hls.js';
import type Mpegts from 'mpegts.js';
import { useEffect, useRef } from 'react';

import type { LiveStreamFormat } from '@/lib/live';

// mpegts.js 只能类型导入：它的运行时代码引用了浏览器全局 self，
// 顶层 import 会在 Next 服务端预渲染时炸掉；运行时改在 FLV 播放时
// 按需动态加载（顺带让 FLV 引擎不进首屏包）。
// 播放页已全局声明 HTMLVideoElement.hls，这里只做局部类型收窄，避免重复声明冲突
type MpegtsPlayer = Mpegts.Player;

/** mpegts.js 动态加载后的运行时形状（其 UMD 类型声明与动态 import 对不齐，手写收口） */
interface MpegtsRuntime {
  isSupported(): boolean;
  createPlayer(
    mediaDataSource: Mpegts.MediaDataSource,
    config?: Mpegts.Config
  ): MpegtsPlayer;
  Events: { ERROR: string };
}
type VideoWithPlayers = HTMLVideoElement & {
  hls?: Hls;
  mpegtsPlayer?: MpegtsPlayer;
};

interface LivePlayerProps {
  /** 已拼好的本站代理播放地址 */
  url: string;
  /** 流格式：hls 走 hls.js/原生 HLS，flv 走 mpegts.js（MSE） */
  format?: LiveStreamFormat;
  /** 频道名，切换时用于强制重建播放器 */
  channelKey: string;
  onError?: (message: string) => void;
}

/**
 * 直播播放器：与点播播放页同一套 Artplayer，
 * HLS 台走 hls.js（直播模式：低延迟、出错自动恢复），
 * FLV 台（虎牙/YY 轮播电影台等）走 mpegts.js 的 MSE 播放。
 */
export default function LivePlayer({
  url,
  format = 'hls',
  channelKey,
  onError,
}: LivePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!containerRef.current || !url) return;

    const art = new Artplayer({
      container: containerRef.current,
      url,
      // 代理地址里看不出真实格式，必须按清单标记显式指定走哪个 customType
      type: format === 'flv' ? 'flv' : 'm3u8',
      volume: 0.7,
      isLive: true,
      muted: false,
      autoplay: true,
      pip: true,
      autoSize: false,
      autoMini: false,
      screenshot: false,
      setting: false,
      loop: false,
      flip: false,
      playbackRate: false,
      aspectRatio: false,
      fullscreen: true,
      fullscreenWeb: true,
      subtitleOffset: false,
      miniProgressBar: false,
      mutex: true,
      playsInline: true,
      autoPlayback: false,
      airplay: true,
      theme: '#22c55e',
      lang: 'zh-cn',
      hotkey: false,
      fastForward: false,
      autoOrientation: true,
      lock: true,
      moreVideoAttr: {
        crossOrigin: 'anonymous',
      },
      customType: {
        flv: function (videoEl: HTMLVideoElement, src: string) {
          const video = videoEl as VideoWithPlayers;
          void (async () => {
            const mpegts = (await import('mpegts.js'))
              .default as unknown as MpegtsRuntime;
            // 引擎加载期间用户可能已换台/离开页面，元素不在文档里就别再起播
            if (!video.isConnected) return;
            if (!mpegts.isSupported()) {
              // 无 MSE 的浏览器（如部分老版本 Safari）播不了 FLV，如实报错
              onErrorRef.current?.(
                '当前浏览器不支持 FLV 播放，请换 Chrome/Edge 或桌面端试试'
              );
              return;
            }
            if (video.mpegtsPlayer) {
              video.mpegtsPlayer.destroy();
            }
            const player = mpegts.createPlayer(
              { type: 'flv', isLive: true, url: src },
              {
                // 直播不攒缓冲：关 stash 并追赶低延迟，避免越看延迟越大
                enableStashBuffer: false,
                liveBufferLatencyChasing: true,
                liveBufferLatencyMaxLatency: 1.5,
                liveBufferLatencyMinRemain: 0.2,
              }
            );
            player.attachMediaElement(video);
            player.load();
            video.mpegtsPlayer = player;
            player.on(mpegts.Events.ERROR, function () {
              onErrorRef.current?.('直播流加载失败，请换个频道或稍后再试');
            });
          })().catch(() => {
            onErrorRef.current?.('直播流加载失败，请换个频道或稍后再试');
          });
        },
        m3u8: function (videoEl: HTMLVideoElement, src: string) {
          const video = videoEl as VideoWithPlayers;
          if (!Hls || !Hls.isSupported()) {
            // Safari 等原生支持 HLS 的浏览器直接走原生播放
            if (video.canPlayType('application/vnd.apple.mpegurl')) {
              video.src = src;
            } else {
              onErrorRef.current?.('当前浏览器不支持 HLS 播放');
            }
            return;
          }
          if (video.hls) {
            video.hls.destroy();
          }
          const hls = new Hls({
            debug: false,
            enableWorker: true,
            lowLatencyMode: true,
            maxBufferLength: 30,
            backBufferLength: 30,
            maxBufferSize: 60 * 1000 * 1000,
          });
          hls.loadSource(src);
          hls.attachMedia(video);
          video.hls = hls;
          hls.on(Hls.Events.ERROR, function (_event: any, data: any) {
            if (!data.fatal) return;
            switch (data.type) {
              case Hls.ErrorTypes.NETWORK_ERROR:
                hls.startLoad();
                break;
              case Hls.ErrorTypes.MEDIA_ERROR:
                hls.recoverMediaError();
                break;
              default:
                onErrorRef.current?.('直播流加载失败，请换个频道或稍后再试');
                hls.destroy();
                break;
            }
          });
        },
      },
    });

    return () => {
      const v = art.video as VideoWithPlayers | undefined;
      if (v?.hls) {
        v.hls.destroy();
      }
      if (v?.mpegtsPlayer) {
        // mpegts 必须先卸源再销毁，避免残留 fetch/MSE 管线继续拉流
        v.mpegtsPlayer.destroy();
      }
      art.destroy(false);
    };
    // channelKey 变化（换台）时重建播放器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, channelKey, format]);

  return (
    <div
      ref={containerRef}
      className='w-full aspect-video bg-black rounded-lg overflow-hidden'
    />
  );
}
