import fs from 'fs';
import path from 'path';
import koffi from 'koffi';
import { ndiLibPath } from './paths';

function fourCC(a: string, b: string, c: string, d: string): number {
  return (
    a.charCodeAt(0) |
    (b.charCodeAt(0) << 8) |
    (c.charCodeAt(0) << 16) |
    (d.charCodeAt(0) << 24)
  );
}

const NDI_BGRA = fourCC('B', 'G', 'R', 'A');
const NDI_PROGRESSIVE = 1;
/** NDIlib_send_timecode_synthesize == INT64_MAX */
const NDI_TIMECODE_SYNTH = 9223372036854775807n;

type NdiApi = {
  send_create: (settings: object) => unknown;
  send_destroy: (inst: unknown) => void;
  send_video_v2: (inst: unknown, frame: object) => void;
};

let cached: NdiApi | null = null;
let initOk = false;

function loadNdi(): NdiApi | null {
  if (cached) return cached;
  const libPath = ndiLibPath();
  if (!libPath || !fs.existsSync(libPath)) return null;

  try {
    const lib = koffi.load(libPath);

    const SendCreate = koffi.struct('NDIlib_send_create_t', {
      p_ndi_name: 'char *',
      p_groups: 'char *',
      clock_video: 'bool',
      clock_audio: 'bool',
    });

    const VideoFrame = koffi.struct('NDIlib_video_frame_v2_t', {
      xres: 'int',
      yres: 'int',
      FourCC: 'uint32_t',
      frame_rate_N: 'int',
      frame_rate_D: 'int',
      picture_aspect_ratio: 'float',
      frame_format_type: 'int',
      timecode: 'int64',
      p_data: 'void *',
      line_stride_in_bytes: 'int',
      p_metadata: 'char *',
      timestamp: 'int64',
    });

    const initialize = lib.func('NDIlib_initialize', 'bool', []);
    const send_create = lib.func('NDIlib_send_create', 'void *', [koffi.pointer(SendCreate)]);
    const send_destroy = lib.func('NDIlib_send_destroy', 'void', ['void *']);
    const send_video_v2 = lib.func('NDIlib_send_send_video_v2', 'void', [
      'void *',
      koffi.pointer(VideoFrame),
    ]);

    if (!initOk) {
      if (!initialize()) return null;
      initOk = true;
    }

    cached = { send_create, send_destroy, send_video_v2 };
    return cached;
  } catch (e) {
    if (process.env.NODE_ENV !== 'production' || process.env.LTE_NDI_DEBUG === '1') {
      console.error('[ndi] load failed', e);
    }
    return null;
  }
}

export function ndiAvailable(): boolean {
  try {
    return !!loadNdi();
  } catch {
    return false;
  }
}

/**
 * BGRA raw → NDI 소스. OBS에는 보통 `HOSTNAME (LIVEU-IN)` 로 표시됩니다.
 */
export class NdiBgraSender {
  private api: NdiApi;
  private inst: unknown;
  private readonly width: number;
  private readonly height: number;
  private readonly fpsN: number;
  private readonly fpsD: number;
  private readonly stride: number;
  readonly name: string;

  constructor(opts: {
    name: string;
    width: number;
    height: number;
    fpsN?: number;
    fpsD?: number;
  }) {
    const api = loadNdi();
    if (!api) throw new Error('NDI 라이브러리를 불러올 수 없습니다');
    this.api = api;
    this.name = opts.name;
    this.width = opts.width;
    this.height = opts.height;
    this.fpsN = opts.fpsN ?? 30;
    this.fpsD = opts.fpsD ?? 1;
    this.stride = this.width * 4;

    this.inst = this.api.send_create({
      p_ndi_name: this.name,
      p_groups: null,
      clock_video: true,
      clock_audio: false,
    });
    if (!this.inst) throw new Error(`NDI 송신기 생성 실패: ${this.name}`);
  }

  get frameBytes(): number {
    return this.stride * this.height;
  }

  sendFrame(bgra: Buffer): void {
    if (bgra.length < this.frameBytes) {
      throw new Error(`프레임 크기 부족: ${bgra.length} < ${this.frameBytes}`);
    }
    this.api.send_video_v2(this.inst, {
      xres: this.width,
      yres: this.height,
      FourCC: NDI_BGRA,
      frame_rate_N: this.fpsN,
      frame_rate_D: this.fpsD,
      picture_aspect_ratio: this.width / Math.max(1, this.height),
      frame_format_type: NDI_PROGRESSIVE,
      timecode: NDI_TIMECODE_SYNTH,
      p_data: bgra,
      line_stride_in_bytes: this.stride,
      p_metadata: null,
      timestamp: 0,
    });
  }

  destroy(): void {
    if (this.inst) {
      try {
        this.api.send_destroy(this.inst);
      } catch {
        /* ignore */
      }
      this.inst = null;
    }
  }
}

/** vendor/lib 경로를 PATH/DYLD에 넣어 DLL 탐색 */
export function prependNdiLibDir(): void {
  const lib = ndiLibPath();
  if (!lib) return;
  const dir = path.dirname(lib);
  const key = process.platform === 'win32' ? 'PATH' : 'DYLD_LIBRARY_PATH';
  const cur = process.env[key] || '';
  if (!cur.split(path.delimiter).includes(dir)) {
    process.env[key] = dir + path.delimiter + cur;
  }
}
