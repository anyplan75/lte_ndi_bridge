import { ChildProcess, spawn, spawnSync } from 'child_process';
import { nativeImage } from 'electron';
import type { ChannelId, ChannelLed, ChannelStats, LatencyMs, OutputLock } from '../shared/types';
import { estimateDelayMs } from '../shared/intercomJoin';
import { resolveBinary } from './paths';
import { NdiBgraSender, ndiAvailable, prependNdiLibDir } from './ndiSend';

/** rtmp://127.0.0.1:1935/iphone → iphone */
function pathNameFromReadUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  } catch {
    const m = url.match(/:\d+\/(.+?)(?:\?|$)/);
    return m?.[1]?.replace(/\/+$/, '') || '';
  }
}

export type RunnerEvent =
  | { type: 'led'; led: ChannelLed }
  | { type: 'stats'; stats: ChannelStats }
  | { type: 'auth_failed'; message: string }
  | { type: 'log'; line: string }
  /** 카드에 실제 영상 썸네일 (JPEG data URL) */
  | { type: 'preview'; jpeg: string }
  /** 디코드 성공 시 카드 에러 문구 제거 */
  | { type: 'clear_error' }
  /** Direct: Cam이 다른 path(예: cam)로 게시하면 카드 path를 맞춤 */
  | { type: 'path_remap'; from: string; to: string };

/** 폰/현장 Cam이 자주 쓰는 path 별칭 (라벨 CAM→cam QR 등) */
const PHONE_PATH_ALIASES = ['iphone', 'galaxy', 'android', 'cam', 'cam1', 'cam2', 'cam3'];

/** 가로 고정 기본. 세로 고정이면 러너가 720×1280으로 바꿈 */
const NDI_W = 1280;
const NDI_H = 720;
/** 저지연: 25fps. 너무 느린 리더는 최신 프레임만 남김 */
const NDI_FPS = 25;
/**
 * 카드 JPEG 프리뷰 최소 간격(ms).
 * 전용 preview IPC + 작은 비트맵 인코딩·previewBusy로 stdout 적체를 막으면서 연속 동기.
 */
const PREVIEW_INTERVAL_MS = 120;

/** BGRA 최근접 축소 — nativeImage에 풀프레임을 넣지 않기 위함 */
function downscaleBgraNearest(
  src: Buffer,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Buffer {
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = Math.floor((y * sh) / dh);
    for (let x = 0; x < dw; x++) {
      const sx = Math.floor((x * sw) / dw);
      const si = (sy * sw + sx) * 4;
      const di = (y * dw + x) * 4;
      out[di] = src[si]!;
      out[di + 1] = src[si + 1]!;
      out[di + 2] = src[si + 2]!;
      out[di + 3] = src[si + 3]!;
    }
  }
  return out;
}

/**
 * MediaMTX SRT/RTMP read → ffmpeg decode → NDI (koffi + Processing.NDI.Lib).
 * 재연결 시 NDI 송신기는 유지해 다른 PC에서 소스가 사라지지 않게 합니다.
 */
export class ChannelRunner {
  private srtProc: ChildProcess | null = null;
  private ffProc: ChildProcess | null = null;
  private ndi: NdiBgraSender | null = null;
  private timer: NodeJS.Timeout | null = null;
  private metricsTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private authFailed = false;
  private udpPort: number;
  private stats: ChannelStats = { resolution: '—', fps: 0, bitrateKbps: 0 };
  private outW = NDI_W;
  private outH = NDI_H;
  private previewW = 320;
  private previewH = 180;
  private lastFrameAt = 0;
  private frameBuf = Buffer.alloc(0);
  private lastPathBytes = 0;
  private lastPathBytesAt = 0;
  private loopGen = 0;
  /** MediaMTX에 게시자가 있으면 true — ffmpeg 재시작만으로 재연결 LED로 떨어지지 않음 */
  private publisherReady = false;
  /**
   * 로컬 읽기: RTSP/TCP 우선(MediaMTX 재먹싱 · Cam RTMP 게시와 큐 경쟁 적음).
   * 연속 실패 시에만 RTMP(FLV)로 폴백.
   */
  private preferRtspPull = true;
  private pullFailStreak = 0;
  private lastPreviewAt = 0;
  /** JPEG 프리뷰 인코딩 중이면 스킵 — 메인 스레드 정체→stdout 적체→Cam RST 방지 */
  private previewBusy = false;
  /**
   * 로컬 MediaMTX API(:9997) 메트릭 사용 여부.
   * Relay(Tailscale 원격 RTMP)는 로컬 API에 path가 없어 404→markPublisherGone 하면 LIVE가 풀림.
   */
  private useLocalMetrics = true;

  constructor(
    readonly id: ChannelId,
    private readonly ndiName: string,
    private readonly getReadUrl: () => string,
    private readonly latencyMs: () => LatencyMs,
    private readonly outputLock: () => OutputLock,
    private readonly onEvent: (e: RunnerEvent) => void,
    udpPort: number,
  ) {
    this.udpPort = udpPort;
    this.applyOutputLock();
  }

  private applyOutputLock(): void {
    if (this.outputLock() === 'portrait') {
      this.outW = 720;
      this.outH = 1280;
      this.previewW = 180;
      this.previewH = 320;
    } else {
      this.outW = 1280;
      this.outH = 720;
      this.previewW = 320;
      this.previewH = 180;
    }
  }

  private delayMs(): number {
    return estimateDelayMs(this.latencyMs());
  }

  start(): void {
    this.stopping = false;
    this.authFailed = false;
    this.applyOutputLock();
    prependNdiLibDir();
    void this.loop();
  }

  stop(): void {
    this.stopping = true;
    this.loopGen += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stopMetricsPoll();
    this.killDecode();
    this.destroyNdi();
    this.onEvent({ type: 'led', led: 'idle' });
  }

  private stopMetricsPoll(): void {
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    this.metricsTimer = null;
  }

  /** 게시자 있음 → LIVE 유지. ffmpeg만 다시 붙을 때는 quiet. */
  private setLed(led: ChannelLed, opts?: { force?: boolean }): void {
    if (
      !opts?.force &&
      led === 'reconnecting' &&
      this.publisherReady &&
      (this.stats.bitrateKbps > 0 || this.stats.fps > 0)
    ) {
      // 메트릭은 살아 있는데 재연결 LED로 가면 프리뷰「신호 대기」에 Stuck
      return;
    }
    this.onEvent({ type: 'led', led });
  }

  /** NDI 첫 프레임 전에도 MediaMTX ready면 카드 LIVE·kbps */
  private markPublisherLive(
    pathName: string,
    data?: {
      ready?: boolean;
      tracks?: unknown[];
      tracks2?: Array<{ codecProps?: { width?: number; height?: number } }>;
    },
  ): void {
    this.publisherReady = true;
    let resolution = `${this.outW}x${this.outH}`;
    const t0 = data?.tracks2?.[0]?.codecProps;
    if (t0?.width && t0?.height) resolution = `${t0.width}x${t0.height}`;
    this.stats = {
      resolution,
      fps: this.stats.fps || NDI_FPS,
      bitrateKbps: this.stats.bitrateKbps || 0,
      delayMs: this.delayMs(),
    };
    this.setLed('streaming', { force: true });
    this.onEvent({ type: 'stats', stats: this.stats });
    this.startMetricsPoll(pathName);
    void this.refreshBitrateFromMediamtx(pathName);
  }

  private markPublisherGone(): void {
    this.publisherReady = false;
    if (this.stats.bitrateKbps !== 0 || this.stats.fps !== 0) {
      this.stats = { resolution: this.stats.resolution, fps: 0, bitrateKbps: 0, delayMs: this.delayMs() };
      this.onEvent({ type: 'stats', stats: this.stats });
    }
    this.lastPathBytes = 0;
    this.lastPathBytesAt = 0;
    this.setLed('reconnecting', { force: true });
  }

  private startMetricsPoll(pathName: string): void {
    if (!pathName) return;
    this.stopMetricsPoll();
    this.metricsTimer = setInterval(() => {
      if (this.stopping) return;
      void this.refreshBitrateFromMediamtx(pathName);
    }, 1000);
  }

  /** ffmpeg/SRT만 종료. NDI 송신기는 유지(다른 PC discovery 유지). */
  private killDecode(): void {
    const procs = [this.ffProc, this.srtProc].filter(Boolean) as ChildProcess[];
    this.ffProc = null;
    this.srtProc = null;
    this.frameBuf = Buffer.alloc(0);
    for (const p of procs) {
      try {
        p.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    // 중복 RTMP reader 방지: TERM 후 짧게 기다렸다가 살아 있으면 KILL
    if (procs.length) {
      setTimeout(() => {
        for (const p of procs) {
          if (p.exitCode == null && p.signalCode == null) {
            try {
              p.kill('SIGKILL');
            } catch {
              /* ignore */
            }
          }
        }
      }, 250);
    }
  }

  private destroyNdi(): void {
    if (this.ndi) {
      try {
        this.ndi.destroy();
      } catch {
        /* ignore */
      }
      this.ndi = null;
    }
  }

  private scheduleReconnect(ms = 2000, opts?: { forceLed?: boolean }): void {
    if (this.stopping || this.authFailed) return;
    this.setLed('reconnecting', { force: opts?.forceLed === true });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), ms);
  }

  private ensureNdi(): boolean {
    if (this.ndi) return true;
    if (!ndiAvailable()) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI DLL 없음 — vendor/.../lib/libndi 또는 NDI Runtime 설치 필요`,
      });
      return false;
    }
    try {
      this.ndi = new NdiBgraSender({
        name: this.ndiName,
        width: this.outW,
        height: this.outH,
        fpsN: NDI_FPS,
        fpsD: 1,
      });
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI 송신 시작 → "${this.ndiName}" (${this.outW}x${this.outH}@${NDI_FPS}) · 재연결 시 유지`,
      });
      return true;
    } catch (e) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI 송신기 실패: ${e instanceof Error ? e.message : String(e)}`,
      });
      return false;
    }
  }

  private pathIsReady(data: {
    ready?: boolean;
    tracks?: unknown[];
  }): boolean {
    return data.ready === true || (Array.isArray(data.tracks) && data.tracks.length > 0);
  }

  /** MediaMTX에 ready인 path 이름 목록 */
  private async listReadyPaths(): Promise<string[]> {
    try {
      const res = await fetch('http://127.0.0.1:9997/v3/paths/list');
      if (!res.ok) return [];
      const data = (await res.json()) as {
        items?: Array<{ name?: string; ready?: boolean; tracks?: unknown[] }>;
      };
      const out: string[] = [];
      for (const item of data.items || []) {
        const name = (item.name || '').trim();
        if (!name) continue;
        if (this.pathIsReady(item)) out.push(name);
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * 게시 path 확정.
   * 카드 path(iphone)와 Cam QR path(cam)가 달라도, Direct 폰 송출이면 ready path를 받아 NDI에 붙입니다.
   */
  private async resolveReadyPublishPath(
    preferred: string,
    gen: number,
    maxMs = 120_000,
  ): Promise<string | null> {
    if (!preferred) return null;
    const candidates = Array.from(
      new Set([preferred, ...PHONE_PATH_ALIASES].map((p) => p.toLowerCase())),
    );
    const started = Date.now();
    let lastLog = 0;
    let apiDownStreak = 0;
    while (!this.stopping && !this.authFailed && gen === this.loopGen) {
      let apiOk = false;
      // 1) 선호 path
      try {
        const res = await fetch(
          `http://127.0.0.1:9997/v3/paths/get/${encodeURIComponent(preferred)}`,
        );
        apiOk = true;
        apiDownStreak = 0;
        if (res.ok) {
          const data = (await res.json()) as {
            ready?: boolean;
            tracks?: unknown[];
            tracks2?: Array<{ codecProps?: { width?: number; height?: number } }>;
          };
          if (this.pathIsReady(data)) {
            this.markPublisherLive(preferred, data);
            return preferred;
          }
        }
      } catch {
        apiDownStreak += 1;
      }

      // 2) 별칭·기타 ready path (Cam이 cam 으로 보내는 경우)
      const ready = await this.listReadyPaths();
      const aliasHit = ready.find((n) => candidates.includes(n.toLowerCase()));
      if (aliasHit) {
        this.markPublisherLive(aliasHit);
        return aliasHit;
      }
      // ready path가 하나뿐이면 그걸로 매칭 (현장 1폰)
      if (ready.length === 1 && ready[0]) {
        this.markPublisherLive(ready[0]);
        return ready[0];
      }

      if (Date.now() - started > maxMs) return null;
      const now = Date.now();
      if (now - lastLog > 8000) {
        lastLog = now;
        const line =
          !apiOk || apiDownStreak > 0
            ? `[${this.id}] MediaMTX API(:9997) 없음 — Homebrew면 api: true 후 restart`
            : `[${this.id}] MediaMTX path "${preferred}" 게시 대기 중… (Cam GO LIVE · path cam/iphone 자동매칭)`;
        this.onEvent({ type: 'log', line });
        this.markPublisherGone();
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    return null;
  }

  private async loop(): Promise<void> {
    if (this.stopping || this.authFailed) return;
    const gen = ++this.loopGen;
    this.killDecode();

    const ffmpeg = resolveBinary('ffmpeg');
    const srtTx = resolveBinary('srt-live-transmit');
    const readUrl = this.getReadUrl();
    const pathName = pathNameFromReadUrl(readUrl);

    if (!ffmpeg) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg 없음/실행불가 — vendor에 정적 ffmpeg 필요(Homebrew 링크는 MAS에서 dyld 실패)`,
      });
      this.scheduleReconnect(5000);
      return;
    }

    if (!this.ensureNdi()) {
      this.scheduleReconnect(5000);
      return;
    }

    // Direct 로컬 RTMP: 게시자 있을 때만 ffmpeg. Relay 원격 RTMP: 로컬 API 대기 없이 바로 pull.
    let effectiveReadUrl = readUrl;
    let effectivePath = pathName;
    this.useLocalMetrics = true;
    if (readUrl.startsWith('rtmp://')) {
      let hostIsLocal = false;
      try {
        const u = new URL(readUrl);
        hostIsLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
      } catch {
        hostIsLocal = false;
      }
      this.useLocalMetrics = hostIsLocal;
      if (hostIsLocal) {
        const readyPath = await this.resolveReadyPublishPath(pathName, gen);
        if (this.stopping || this.authFailed || gen !== this.loopGen) return;
        if (!readyPath) {
          this.onEvent({
            type: 'log',
            line: `[${this.id}] path "${pathName}" 게시 없음 — 재대기`,
          });
          this.scheduleReconnect(2000);
          return;
        }
        effectivePath = readyPath;
        effectiveReadUrl = `rtmp://127.0.0.1:1935/${readyPath}`;
        if (readyPath !== pathName) {
          this.onEvent({
            type: 'path_remap',
            from: pathName,
            to: readyPath,
          });
          this.onEvent({
            type: 'log',
            line: `[${this.id}] Cam path 매칭: "${pathName}" → "${readyPath}" (MediaMTX ready)`,
          });
        }
      } else {
        const safe = readUrl.replace(/([?&]pass=)[^&]*/i, '$1***');
        this.onEvent({
          type: 'log',
          line: `[${this.id}] Relay 원격 RTMP 읽기 ← ${safe}`,
        });
      }
    } else if (readUrl.startsWith('srt://')) {
      // SRT Relay: 로컬 API로 path ready를 알 수 없음
      this.useLocalMetrics = false;
    }

    if (this.stopping || this.authFailed || gen !== this.loopGen) return;

    const ffHasSrt = this.ffmpegSupportsSrt(ffmpeg);
    if (
      ffHasSrt ||
      effectiveReadUrl.startsWith('rtmp://') ||
      effectiveReadUrl.startsWith('udp://') ||
      effectiveReadUrl.startsWith('rtsp://')
    ) {
      // 로컬: RTSP/TCP 우선. 원격 Relay: RTMP 그대로.
      // probesize/analyzeduration 완화 — mid-GOP 조인 demux I/O·검정 프리뷰 방지
      // rw_timeout 은 RTMP/HTTP 전용 — RTSP에 넣으면 "Option not found"로 즉시 실패.
      const pull = this.pickLocalPull(effectiveReadUrl);
      const timeoutArgs =
        pull.via === 'rtmp' || pull.url.startsWith('rtmp://')
          ? (['-rw_timeout', '8000000'] as string[])
          : [];
      // ffmpeg RTMP 기본 버퍼 3000ms가 체감 지연의 큰 원인
      const rtmpLowDelay =
        pull.via === 'rtmp' || pull.url.startsWith('rtmp://')
          ? (['-rtmp_buffer', '100', '-rtmp_live', '-1'] as string[])
          : [];
      const inputArgs = [
        ...pull.extraArgs,
        ...rtmpLowDelay,
        '-fflags',
        'nobuffer',
        '-flags',
        'low_delay',
        '-max_delay',
        '0',
        ...timeoutArgs,
        '-probesize',
        '32768',
        '-analyzeduration',
        '0',
        '-thread_queue_size',
        '8',
        '-i',
        pull.url,
      ];
      const safePull = pull.url.replace(/([?&]pass=)[^&]*/i, '$1***');
      this.onEvent({
        type: 'log',
        line: `[${this.id}] pull ${pull.via} ← ${safePull}`,
      });
      this.spawnFfmpegToNdi(ffmpeg, inputArgs, gen, effectivePath);
      return;
    }

    if (!srtTx) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] SRT 지원 ffmpeg 또는 srt-live-transmit 필요`,
      });
      this.scheduleReconnect(3000);
      return;
    }

    const udp = `udp://127.0.0.1:${this.udpPort}?pkt_size=1316`;
    this.srtProc = spawn(srtTx, ['-a', 'yes', '-ll', 'error', readUrl, udp], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.srtProc.stderr?.on('data', (buf: Buffer) => {
      const line = buf.toString();
      if (/auth|401|reject|forbidden|denied/i.test(line)) this.markAuthFailed(line);
    });
    this.srtProc.on('exit', (code) => {
      if (this.stopping || this.authFailed || gen !== this.loopGen) return;
      this.onEvent({ type: 'log', line: `[${this.id}] srt-live-transmit 종료 code=${code}` });
      this.killDecode();
      this.scheduleReconnect(2000);
    });

    setTimeout(() => {
      if (this.stopping || this.authFailed || gen !== this.loopGen) return;
      this.spawnFfmpegToNdi(
        ffmpeg,
        [
          '-fflags',
          'nobuffer',
          '-flags',
          'low_delay',
          '-max_delay',
          '0',
          '-probesize',
          '32768',
          '-analyzeduration',
          '0',
          '-i',
          `udp://127.0.0.1:${this.udpPort}`,
        ],
        gen,
      );
    }, 400);
  }

  private ffmpegSupportsSrt(ffmpeg: string): boolean {
    try {
      const r = spawnSync(ffmpeg, ['-hide_banner', '-protocols'], {
        encoding: 'utf8',
        timeout: 5000,
      });
      return /\bsrt\b/i.test(`${r.stdout || ''}\n${r.stderr || ''}`);
    } catch {
      return false;
    }
  }

  /** 로컬 읽기 URL: RTSP/TCP 또는 RTMP */
  private pickLocalPull(readUrl: string): {
    url: string;
    via: 'rtsp' | 'rtmp' | 'other';
    extraArgs: string[];
  } {
    if (!readUrl.startsWith('rtmp://')) {
      return { url: readUrl, via: 'other', extraArgs: [] };
    }
    try {
      const u = new URL(readUrl);
      if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
        return { url: readUrl, via: 'rtmp', extraArgs: [] };
      }
      const path = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
      if (!path) return { url: readUrl, via: 'rtmp', extraArgs: [] };
      if (this.preferRtspPull) {
        return {
          url: `rtsp://127.0.0.1:8554/${path}`,
          via: 'rtsp',
          extraArgs: ['-rtsp_transport', 'tcp', '-reorder_queue_size', '0'],
        };
      }
      return {
        url: `rtmp://127.0.0.1:1935/${path}`,
        via: 'rtmp',
        extraArgs: [],
      };
    } catch {
      return { url: readUrl, via: 'rtmp', extraArgs: [] };
    }
  }

  private notePullResult(ok: boolean): void {
    if (ok) {
      this.pullFailStreak = 0;
      return;
    }
    this.pullFailStreak += 1;
    if (this.pullFailStreak >= 2) {
      this.preferRtspPull = !this.preferRtspPull;
      this.pullFailStreak = 0;
      this.onEvent({
        type: 'log',
        line: `[${this.id}] 로컬 읽기 폴백 → ${this.preferRtspPull ? 'RTSP/TCP' : 'RTMP'}`,
      });
    }
  }

  /** ffmpeg → stdout BGRA raw → NdiBgraSender */
  private spawnFfmpegToNdi(
    ffmpeg: string,
    inputArgs: string[],
    gen: number,
    forcedPathName?: string,
  ): void {
    if (!this.ndi || gen !== this.loopGen) return;
    const frameBytes = this.ndi.frameBytes;
    const vf = `fps=${NDI_FPS},scale=${this.outW}:${this.outH}:force_original_aspect_ratio=decrease,pad=${this.outW}:${this.outH}:(ow-iw)/2:(oh-ih)/2:black,format=bgra`;

    const args = [
      '-hide_banner',
      '-loglevel',
      'warning',
      ...inputArgs,
      '-an',
      '-vsync',
      'drop',
      '-vf',
      vf,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'bgra',
      '-flush_packets',
      '1',
      'pipe:1',
    ];

    this.ffProc = spawn(ffmpeg, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });
    // ready면 이미 streaming — ffmpeg 기동만으로 reconnecting으로 되돌리지 않음
    this.onEvent({
      type: 'log',
      line: `[${this.id}] ffmpeg 읽기 시작 ← ${inputArgs[inputArgs.length - 1] || '?'}${
        forcedPathName ? ` (path ${forcedPathName})` : ''
      } · bin=${ffmpeg}`,
    });

    let sawStream = false;
    let frames = 0;
    let lastStat = Date.now();
    let stderrBuf = '';
    const readUrl = inputArgs[inputArgs.length - 1] || '';
    const pathName = forcedPathName || pathNameFromReadUrl(readUrl);
    this.startMetricsPoll(pathName);

    this.ffProc.stdout?.on('data', (chunk: Buffer) => {
      if (!this.ndi || this.stopping || gen !== this.loopGen) return;
      this.frameBuf = Buffer.concat([this.frameBuf, chunk]);
      // 적체되면 최신 1프레임만 남김 — stdout 백프레셔 → MediaMTX "reader too slow" 방지
      const queued = Math.floor(this.frameBuf.length / frameBytes);
      if (queued > 1) {
        this.frameBuf = this.frameBuf.subarray((queued - 1) * frameBytes);
      }
      while (this.frameBuf.length >= frameBytes) {
        const frame = this.frameBuf.subarray(0, frameBytes);
        this.frameBuf = this.frameBuf.subarray(frameBytes);
        try {
          const frameCopy = Buffer.from(frame);
          this.ndi.sendFrame(frameCopy);
          frames += 1;
          if (!sawStream) {
            sawStream = true;
            this.publisherReady = true;
            this.notePullResult(true);
            this.setLed('streaming', { force: true });
            this.lastFrameAt = Date.now();
            this.stats = {
              resolution: `${this.outW}x${this.outH}`,
              fps: NDI_FPS,
              bitrateKbps: this.stats.bitrateKbps || 0,
              delayMs: this.delayMs(),
            };
            this.onEvent({ type: 'clear_error' });
            this.onEvent({ type: 'stats', stats: this.stats });
            this.onEvent({
              type: 'log',
              line: `[${this.id}] NDI 프레임 송출 중 — OBS/다른 PC에서 "${this.ndiName}" (같은 LAN·방화벽 허용)`,
            });
            this.emitPreviewJpeg(frameCopy);
          }
          const now = Date.now();
          if (now - this.lastPreviewAt >= PREVIEW_INTERVAL_MS) {
            this.emitPreviewJpeg(frameCopy);
          }
          if (now - lastStat >= 2000) {
            const elapsed = Math.max(1, now - lastStat);
            const fps = Math.round((frames * 1000) / elapsed);
            frames = 0;
            lastStat = now;
            this.stats = { ...this.stats, fps, delayMs: this.delayMs() };
            this.onEvent({ type: 'stats', stats: this.stats });
            void this.refreshBitrateFromMediamtx(pathName);
          }
        } catch (e) {
          this.onEvent({
            type: 'log',
            line: `[${this.id}] NDI send 오류: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
    });

    this.ffProc.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString();
      stderrBuf = (stderrBuf + text).slice(-4000);
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (/401|Unauthorized|authentication failed|auth/i.test(line)) {
          this.markAuthFailed(line);
          return;
        }
        if (/Library not loaded|dyld|image not found/i.test(line)) {
          this.onEvent({
            type: 'log',
            line: `[${this.id}] ffmpeg dyld 실패 — 정적 vendor ffmpeg 필요: ${line.slice(0, 180)}`,
          });
          return;
        }
        if (/error|failed|invalid|Input\/output|Server error|No such/i.test(line)) {
          this.onEvent({ type: 'log', line: `[${this.id}] ffmpeg: ${line.slice(0, 200)}` });
        }
      }
    });

    this.ffProc.on('error', (err) => {
      if (this.stopping || this.authFailed || gen !== this.loopGen) return;
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg spawn 오류: ${err.message}`,
      });
      this.killDecode();
      this.scheduleReconnect(3000);
    });

    this.ffProc.on('exit', (code) => {
      if (this.stopping || this.authFailed || gen !== this.loopGen) return;
      const publisherCut =
        /Input\/output error|Connection reset|Broken pipe|Server error|Immediate exit/i.test(
          stderrBuf,
        );
      const hint = /Library not loaded|dyld/i.test(stderrBuf)
        ? ' (dyld — 정적 ffmpeg 재배포 필요)'
        : /too slow|buffer/i.test(stderrBuf)
          ? ' (reader too slow — 프레임 드롭·RTSP 유지)'
          : publisherCut
            ? ' (Cam/게시 RST — demux I/O는 증상, 게시 복귀 대기)'
            : !sawStream
              ? ' (아직 게시 스트림 없음 또는 읽기 실패)'
              : ' (게시 끊김 — NDI 유지·재연결)';
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg 종료 code=${code}${hint}`,
      });
      // Cam RST로 생긴 demux I/O는 pull 프로토콜 실패로 세지 않음(RTMP↔RTSP  thrash 방지)
      if (!sawStream && !publisherCut) this.notePullResult(false);
      this.killDecode();
      // 게시 RST 직후 즉시 재attach하면 reader가 겹쳐 Cam이 다시 RST 됨 → 백오프
      const delay = publisherCut ? 2500 : sawStream ? 1200 : 1800;
      this.scheduleReconnect(delay, {
        forceLed: !this.publisherReady,
      });
    });
  }

  /** BGRA 프레임 → 카드용 JPEG (비동기 — stdout 드레인 막지 않음) */
  private emitPreviewJpeg(bgra: Buffer): void {
    if (this.previewBusy) return;
    const now = Date.now();
    if (now - this.lastPreviewAt < PREVIEW_INTERVAL_MS) return;
    this.previewBusy = true;
    this.lastPreviewAt = now;
    // 풀 1280×720 nativeImage+resize는 메인 정체로 프리뷰가 스틸이 됨 → 먼저 축소
    const small = downscaleBgraNearest(bgra, this.outW, this.outH, this.previewW, this.previewH);
    setImmediate(() => {
      try {
        const img = nativeImage.createFromBitmap(small, {
          width: this.previewW,
          height: this.previewH,
        });
        if (img.isEmpty()) return;
        const jpeg = img.toJPEG(50);
        if (!jpeg.length) return;
        this.onEvent({
          type: 'preview',
          jpeg: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        });
      } catch {
        /* 프리뷰 실패는 NDI 송출과 무관 */
      } finally {
        this.previewBusy = false;
      }
    });
  }

  /** MediaMTX API로 게시 수신 비트레이트(kbps) 갱신 */
  private async refreshBitrateFromMediamtx(pathName: string): Promise<void> {
    if (!pathName || this.stopping || !this.useLocalMetrics) return;
    try {
      const res = await fetch(`http://127.0.0.1:9997/v3/paths/get/${encodeURIComponent(pathName)}`);
      if (!res.ok) {
        this.markPublisherGone();
        return;
      }
      const data = (await res.json()) as {
        bytesReceived?: number;
        inboundBytes?: number;
        ready?: boolean;
        tracks?: unknown[];
      };
      if (!this.pathIsReady(data)) {
        this.markPublisherGone();
        return;
      }
      this.publisherReady = true;
      const bytes = Number(data.bytesReceived ?? data.inboundBytes ?? 0);
      const now = Date.now();
      if (this.lastPathBytesAt > 0 && bytes >= this.lastPathBytes) {
        const elapsed = Math.max(1, now - this.lastPathBytesAt);
        const bitrateKbps = Math.round(((bytes - this.lastPathBytes) * 8) / elapsed);
        if (bitrateKbps >= 0) {
          this.stats = {
            ...this.stats,
            resolution: this.stats.resolution === '—' ? `${this.outW}x${this.outH}` : this.stats.resolution,
            bitrateKbps,
            delayMs: this.delayMs(),
          };
          this.onEvent({ type: 'stats', stats: this.stats });
          if (bitrateKbps > 0) this.setLed('streaming', { force: true });
        }
      }
      this.lastPathBytes = bytes;
      this.lastPathBytesAt = now;
    } catch {
      /* API 없거나 경로 대기 중 */
    }
  }

  private markAuthFailed(line: string): void {
    this.authFailed = true;
    this.killDecode();
    this.destroyNdi();
    this.onEvent({ type: 'auth_failed', message: line.slice(0, 200) });
    this.onEvent({ type: 'led', led: 'auth_failed' });
  }
}
