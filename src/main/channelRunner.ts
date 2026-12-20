import { ChildProcess, spawn, spawnSync } from 'child_process';
import type { ChannelId, ChannelLed, ChannelStats, LatencyMs } from '../shared/types';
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
  | { type: 'log'; line: string };

/** NDI 송출 고정 해상도 (BGRA 프레임 크기 안정화) */
const NDI_W = 1280;
const NDI_H = 720;
const NDI_FPS = 30;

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
  private frameBuf = Buffer.alloc(0);
  private lastPathBytes = 0;
  private lastPathBytesAt = 0;
  private loopGen = 0;

  constructor(
    readonly id: ChannelId,
    private readonly ndiName: string,
    private readonly getReadUrl: () => string,
    private readonly latencyMs: () => LatencyMs,
    private readonly onEvent: (e: RunnerEvent) => void,
    udpPort: number,
  ) {
    this.udpPort = udpPort;
  }

  start(): void {
    this.stopping = false;
    this.authFailed = false;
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

  /**
   * NDI 첫 프레임 전에 MediaMTX ready만으로도 카드 메트릭·LIVE를 켠다.
   * Cam이 짧게만 붙어 있어도 「신호 대기」에 고정되지 않게 한다.
   */
  private markPublisherLive(
    pathName: string,
    data?: {
      ready?: boolean;
      tracks?: unknown[];
      tracks2?: Array<{ codecProps?: { width?: number; height?: number } }>;
    },
  ): void {
    let resolution = `${NDI_W}x${NDI_H}`;
    const t0 = data?.tracks2?.[0]?.codecProps;
    if (t0?.width && t0?.height) resolution = `${t0.width}x${t0.height}`;
    this.stats = {
      resolution,
      fps: this.stats.fps || NDI_FPS,
      bitrateKbps: this.stats.bitrateKbps || 0,
    };
    this.onEvent({ type: 'led', led: 'streaming' });
    this.onEvent({ type: 'stats', stats: this.stats });
    this.startMetricsPoll(pathName);
    void this.refreshBitrateFromMediamtx(pathName);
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
    for (const p of [this.ffProc, this.srtProc]) {
      if (!p) continue;
      try {
        p.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    this.ffProc = null;
    this.srtProc = null;
    this.frameBuf = Buffer.alloc(0);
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

  private scheduleReconnect(ms = 2000): void {
    if (this.stopping || this.authFailed) return;
    this.onEvent({ type: 'led', led: 'reconnecting' });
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
        width: NDI_W,
        height: NDI_H,
        fpsN: NDI_FPS,
        fpsD: 1,
      });
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI 송신 시작 → "${this.ndiName}" (${NDI_W}x${NDI_H}@${NDI_FPS}) · 재연결 시 유지`,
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

  /**
   * MediaMTX에 게시자가 붙을 때까지 대기.
   * 스트림 없이 ffmpeg를 띄우면 즉시 종료→재연결 thrashing + NDI 깜빡임.
   */
  private async waitForPublisher(pathName: string, gen: number, maxMs = 120_000): Promise<boolean> {
    if (!pathName) return true;
    const started = Date.now();
    let lastLog = 0;
    let apiDownStreak = 0;
    while (!this.stopping && !this.authFailed && gen === this.loopGen) {
      let apiOk = false;
      try {
        const res = await fetch(
          `http://127.0.0.1:9997/v3/paths/get/${encodeURIComponent(pathName)}`,
        );
        apiOk = true;
        apiDownStreak = 0;
        if (res.ok) {
          const data = (await res.json()) as {
            ready?: boolean;
            tracks?: unknown[];
            tracks2?: Array<{ codecProps?: { width?: number; height?: number } }>;
            readers?: unknown[];
            bytesReceived?: number;
          };
          if (data.ready === true || (Array.isArray(data.tracks) && data.tracks.length > 0)) {
            this.markPublisherLive(pathName, data);
            return true;
          }
        }
      } catch {
        apiDownStreak += 1;
      }
      if (Date.now() - started > maxMs) return false;
      const now = Date.now();
      if (now - lastLog > 8000) {
        lastLog = now;
        const line =
          !apiOk || apiDownStreak > 0
            ? `[${this.id}] MediaMTX API(:9997) 없음 — Homebrew면 api: true 후 restart, 또는 brew stop 뒤 start-direct-mediamtx.sh`
            : `[${this.id}] MediaMTX path "${pathName}" 게시 대기 중… (Cam GO LIVE 후 NDI 송출)`;
        this.onEvent({ type: 'log', line });
        this.onEvent({ type: 'led', led: 'reconnecting' });
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    return false;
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

    // Direct 로컬 RTMP 읽기: 게시자가 있을 때만 ffmpeg 기동
    if (readUrl.startsWith('rtmp://')) {
      const ready = await this.waitForPublisher(pathName, gen);
      if (this.stopping || this.authFailed || gen !== this.loopGen) return;
      if (!ready) {
        this.onEvent({
          type: 'log',
          line: `[${this.id}] path "${pathName}" 게시 없음 — 재대기`,
        });
        this.scheduleReconnect(2000);
        return;
      }
    }

    if (this.stopping || this.authFailed || gen !== this.loopGen) return;

    const ffHasSrt = this.ffmpegSupportsSrt(ffmpeg);
    if (ffHasSrt || readUrl.startsWith('rtmp://') || readUrl.startsWith('udp://') || readUrl.startsWith('rtsp://')) {
      // 저지연·빠른 프로브로 MediaMTX "reader too slow" 완화
      const inputArgs = [
        '-fflags',
        'nobuffer+discardcorrupt',
        '-flags',
        'low_delay',
        '-probesize',
        '32768',
        '-analyzeduration',
        '0',
        '-thread_queue_size',
        '512',
        '-i',
        this.preferLocalRtsp(readUrl),
      ];
      this.spawnFfmpegToNdi(ffmpeg, inputArgs, gen);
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
        ['-fflags', 'nobuffer', '-flags', 'low_delay', '-i', `udp://127.0.0.1:${this.udpPort}`],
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

  /** 로컬 RTMP 재읽기 대신 RTSP(8554) — 큐 적체·reader too slow 완화. 실패 시 호출측이 RTMP 유지. */
  private preferLocalRtsp(readUrl: string): string {
    if (!readUrl.startsWith('rtmp://')) return readUrl;
    try {
      const u = new URL(readUrl);
      if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return readUrl;
      const path = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
      if (!path) return readUrl;
      return `rtsp://127.0.0.1:8554/${path}`;
    } catch {
      return readUrl;
    }
  }

  /** ffmpeg → stdout BGRA raw → NdiBgraSender */
  private spawnFfmpegToNdi(ffmpeg: string, inputArgs: string[], gen: number): void {
    if (!this.ndi || gen !== this.loopGen) return;
    const frameBytes = this.ndi.frameBytes;
    const vf = `fps=${NDI_FPS},scale=${NDI_W}:${NDI_H}:force_original_aspect_ratio=decrease,pad=${NDI_W}:${NDI_H}:(ow-iw)/2:(oh-ih)/2:black,format=bgra`;

    const args = [
      '-hide_banner',
      '-loglevel',
      'warning',
      ...inputArgs,
      '-an',
      '-vf',
      vf,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'bgra',
      'pipe:1',
    ];

    this.ffProc = spawn(ffmpeg, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });
    // MediaMTX ready면 이미 streaming — ffmpeg 기동만으로 reconnecting으로 되돌리지 않음
    this.onEvent({
      type: 'log',
      line: `[${this.id}] ffmpeg 읽기 시작 ← ${inputArgs[inputArgs.length - 1] || '?'}`,
    });

    let sawStream = false;
    let frames = 0;
    let lastStat = Date.now();
    let stderrBuf = '';
    const readUrl = inputArgs[inputArgs.length - 1] || '';
    const pathName = pathNameFromReadUrl(readUrl);
    this.startMetricsPoll(pathName);

    this.ffProc.stdout?.on('data', (chunk: Buffer) => {
      if (!this.ndi || this.stopping || gen !== this.loopGen) return;
      this.frameBuf = Buffer.concat([this.frameBuf, chunk]);
      while (this.frameBuf.length >= frameBytes) {
        const frame = this.frameBuf.subarray(0, frameBytes);
        this.frameBuf = this.frameBuf.subarray(frameBytes);
        try {
          this.ndi.sendFrame(Buffer.from(frame));
          frames += 1;
          if (!sawStream) {
            sawStream = true;
            this.onEvent({ type: 'led', led: 'streaming' });
            this.stats = {
              resolution: `${NDI_W}x${NDI_H}`,
              fps: NDI_FPS,
              bitrateKbps: this.stats.bitrateKbps || 0,
            };
            this.onEvent({ type: 'stats', stats: this.stats });
            this.onEvent({
              type: 'log',
              line: `[${this.id}] NDI 프레임 송출 중 — OBS/다른 PC에서 "${this.ndiName}" (같은 LAN·방화벽 허용)`,
            });
          }
          const now = Date.now();
          if (now - lastStat >= 2000) {
            const elapsed = Math.max(1, now - lastStat);
            const fps = Math.round((frames * 1000) / elapsed);
            frames = 0;
            lastStat = now;
            this.stats = { ...this.stats, fps };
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
      const hint = /Library not loaded|dyld/i.test(stderrBuf)
        ? ' (dyld — 정적 ffmpeg 재배포 필요)'
        : !sawStream
          ? ' (아직 게시 스트림 없음 또는 읽기 실패)'
          : ' (게시 끊김 — NDI 유지·재연결)';
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg 종료 code=${code}${hint}`,
      });
      this.killDecode();
      // 게시가 다시 붙을 때까지 짧게 대기 후 재시도 (NDI 송신기는 유지)
      this.scheduleReconnect(sawStream ? 1500 : 2000);
    });
  }

  /** MediaMTX API로 게시 수신 비트레이트(kbps) 갱신 */
  private async refreshBitrateFromMediamtx(pathName: string): Promise<void> {
    if (!pathName || this.stopping) return;
    try {
      const res = await fetch(`http://127.0.0.1:9997/v3/paths/get/${encodeURIComponent(pathName)}`);
      if (!res.ok) {
        // 게시 끊김 → 카드는 신호 대기로 (NDI 송신기는 유지)
        if (this.stats.bitrateKbps !== 0 || this.stats.fps !== 0) {
          this.stats = { resolution: this.stats.resolution, fps: 0, bitrateKbps: 0 };
          this.onEvent({ type: 'stats', stats: this.stats });
        }
        this.onEvent({ type: 'led', led: 'reconnecting' });
        this.lastPathBytes = 0;
        this.lastPathBytesAt = 0;
        return;
      }
      const data = (await res.json()) as {
        bytesReceived?: number;
        inboundBytes?: number;
        ready?: boolean;
      };
      if (data.ready === false) {
        this.onEvent({ type: 'led', led: 'reconnecting' });
      }
      const bytes = Number(data.bytesReceived ?? data.inboundBytes ?? 0);
      const now = Date.now();
      if (this.lastPathBytesAt > 0 && bytes >= this.lastPathBytes) {
        const elapsed = Math.max(1, now - this.lastPathBytesAt);
        const bitrateKbps = Math.round(((bytes - this.lastPathBytes) * 8) / elapsed);
        if (bitrateKbps >= 0) {
          this.stats = { ...this.stats, bitrateKbps };
          this.onEvent({ type: 'stats', stats: this.stats });
          if (bitrateKbps > 0) this.onEvent({ type: 'led', led: 'streaming' });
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
