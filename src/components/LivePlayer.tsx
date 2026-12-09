'use client';

import Artplayer from 'artplayer';
import Hls from 'hls.js';
import { useEffect, useRef } from 'react';

// 播放页已全局声明 HTMLVideoElement.hls，这里只做局部类型收窄，避免重复声明冲突
type VideoWithHls = HTMLVideoElement & { hls?: Hls };

interface LivePlayerProps {
  /** 已拼好的本站代理播放地址 */
  url: string;
  /** 频道名，切换时用于强制重建播放器 */
  channelKey: string;
  onError?: (message: string) => void;
}

/**
 * 直播播放器：与点播播放页同一套 Artplayer + hls.js，
 * 针对直播流调整：isLive 模式（无进度条/不可拖动）、低延迟、出错自动恢复。
 */
export default function LivePlayer({ url, channelKey, onError }: LivePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!containerRef.current || !url) return;

    const art = new Artplayer({
      container: containerRef.current,
      url,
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
        m3u8: function (videoEl: HTMLVideoElement, src: string) {
          const video = videoEl as VideoWithHls;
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
      const v = art.video as VideoWithHls | undefined;
      if (v?.hls) {
        v.hls.destroy();
      }
      art.destroy(false);
    };
    // channelKey 变化（换台）时重建播放器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, channelKey]);

  return (
    <div
      ref={containerRef}
      className='w-full aspect-video bg-black rounded-lg overflow-hidden'
    />
  );
}
