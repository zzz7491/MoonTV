/**
 * mux.js 最小类型声明（官方包未带 TS 类型）。
 * 本站只深路径引 transmuxer 本体，避开顶层入口连带的
 * probe/caption-parser（它们依赖无解的 'global/window'）。
 */
declare module 'mux.js/cjs/mp4/transmuxer.js' {
  export interface MuxMp4Segment {
    initSegment: Uint8Array;
    data: Uint8Array;
  }

  export class Transmuxer {
    constructor(options?: { remux?: boolean; keepOriginalTimestamps?: boolean });
    on(event: 'data', handler: (segment: MuxMp4Segment) => void): void;
    on(event: 'done', handler: () => void): void;
    push(data: Uint8Array): void;
    flush(): void;
  }
}
