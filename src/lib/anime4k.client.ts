/* eslint-disable no-console */

/**
 * Anime4K 超分挂载层（第 3 批 卡 9）：按方法重写，不直抄任何仓的
 * 渲染器——渲染管线用现成 npm 包 anime4k-webgpu（MIT）的 render()
 * + ModeA 预设（Restore + x2 Upscale），本层只做挂载/卸载与画布
 * 覆盖管理（借鉴 Plus 自研渲染器的挂载思路，见 NOTICE）。
 *
 * 口径（PLAN 卡 9 定版）：
 * - 默认关，设置手动开；只对点播开（直播页不挂）；WebGPU 不可用
 *   直接提示不支持，不做 WebGL 回退。
 * - 已知限制：anime4k-webgpu 的 render() 没有停止 API，其内部以
 *   requestVideoFrameCallback 驱动；关闭超分时本层移除画布并恢复
 *   原视频显示，但离屏渲染会持续到视频元素销毁（切集/离开页面）
 *   为止。UI 文案已如实提示，iPad 真机性能验收后再决定是否深改。
 */

export function isWebGPUSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'gpu' in navigator &&
    typeof HTMLVideoElement !== 'undefined'
  );
}

export interface Anime4KHandle {
  destroy: () => void;
}

/**
 * 把超分画布覆盖到 video 元素上并启动管线。
 * video 必须已有所属布局尺寸（clientWidth>0）且已加载元数据。
 * 失败（WebGPU 初始化/管线构建）抛错，由调用方提示用户。
 */
export async function mountAnime4K(
  video: HTMLVideoElement
): Promise<Anime4KHandle> {
  if (!isWebGPUSupported()) {
    throw new Error('当前浏览器不支持 WebGPU，无法启用超分');
  }
  const parent = video.parentElement;
  if (!parent) throw new Error('播放器容器未就绪');

  const { render, ModeA } = await import('anime4k-webgpu');

  const canvas = document.createElement('canvas');
  const nativeWidth = video.videoWidth || video.clientWidth;
  const nativeHeight = video.videoHeight || video.clientHeight;
  canvas.width = Math.min(nativeWidth * 2, 3840);
  canvas.height = Math.min(nativeHeight * 2, 2160);
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;z-index:5;pointer-events:none;background:#000;';
  canvas.dataset.anime4kCanvas = 'true';

  const previousPosition = parent.style.position;
  if (getComputedStyle(parent).position === 'static') {
    parent.style.position = 'relative';
  }
  parent.appendChild(canvas);

  const previousVisibility = video.style.visibility;
  try {
    await render({
      video,
      canvas,
      pipelineBuilder: (device, inputTexture) => [
        new ModeA({
          device,
          inputTexture,
          nativeDimensions: { width: nativeWidth, height: nativeHeight },
          targetDimensions: { width: canvas.width, height: canvas.height },
        }),
      ],
    });
  } catch (e) {
    canvas.remove();
    parent.style.position = previousPosition;
    throw e;
  }
  // 管线接管画面后隐藏原视频（声音仍从 video 出），避免双层叠影
  video.style.visibility = 'hidden';

  return {
    destroy: () => {
      video.style.visibility = previousVisibility;
      canvas.remove();
      parent.style.position = previousPosition;
    },
  };
}
