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
 * MediaMTX SRT read → ffmpeg decode → NDI (koffi + Processing.NDI.Lib).
 * ffmpeg에 libndi muxer가 없어도 시스템/vendor NDI DLL로 실제 송출합니다.
 */
export class ChannelRunner {
  private srtProc: ChildProcess | null = null;
  private ffProc: ChildProcess | null = null;
  private ndi: NdiBgraSender | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private authFailed = false;
  private udpPort: number;
  private stats: ChannelStats = { resolution: '—', fps: 0, bitrateKbps: 0 };
  private frameBuf = Buffer.alloc(0);
  private lastPathBytes = 0;
  private lastPathBytesAt = 0;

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
    this.loop();
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.killChildren();
    this.onEvent({ type: 'led', led: 'idle' });
  }

  private killChildren(): void {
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
    if (this.ndi) {
      try {
        this.ndi.destroy();
      } catch {
        /* ignore */
      }
      this.ndi = null;
    }
    this.frameBuf = Buffer.alloc(0);
  }

  private scheduleReconnect(ms = 2000): void {
    if (this.stopping || this.authFailed) return;
    this.onEvent({ type: 'led', led: 'reconnecting' });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.loop(), ms);
  }

  private loop(): void {
    if (this.stopping || this.authFailed) return;
    this.killChildren();

    const ffmpeg = resolveBinary('ffmpeg');
    const srtTx = resolveBinary('srt-live-transmit');
    const readUrl = this.getReadUrl();

    if (!ffmpeg) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg 없음/실행불가 — vendor에 정적 ffmpeg 필요(Homebrew 링크는 MAS에서 dyld 실패)`,
      });
      this.scheduleReconnect(5000);
      return;
    }

    if (!ndiAvailable()) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI DLL 없음 — vendor/.../lib/Processing.NDI.Lib 또는 NDI Runtime 설치 필요`,
      });
      this.scheduleReconnect(5000);
      return;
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
        line: `[${this.id}] NDI 송신 시작 → "${this.ndiName}" (${NDI_W}x${NDI_H}@${NDI_FPS})`,
      });
    } catch (e) {
      this.onEvent({
        type: 'log',
        line: `[${this.id}] NDI 송신기 실패: ${e instanceof Error ? e.message : String(e)}`,
      });
      this.scheduleReconnect(3000);
      return;
    }

    const ffHasSrt = this.ffmpegSupportsSrt(ffmpeg);
    if (ffHasSrt) {
      this.spawnFfmpegToNdi(ffmpeg, ['-fflags', 'nobuffer', '-flags', 'low_delay', '-i', readUrl]);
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
      if (this.stopping || this.authFailed) return;
      this.onEvent({ type: 'log', line: `[${this.id}] srt-live-transmit 종료 code=${code}` });
      this.killChildren();
      this.scheduleReconnect(2000);
    });

    setTimeout(() => {
      if (this.stopping || this.authFailed) return;
      this.spawnFfmpegToNdi(ffmpeg, [
        '-fflags',
        'nobuffer',
        '-flags',
        'low_delay',
        '-i',
        `udp://127.0.0.1:${this.udpPort}`,
      ]);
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

  /** ffmpeg → stdout BGRA raw → NdiBgraSender */
  private spawnFfmpegToNdi(ffmpeg: string, inputArgs: string[]): void {
    if (!this.ndi) return;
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
    this.onEvent({ type: 'led', led: 'reconnecting' });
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

    this.ffProc.stdout?.on('data', (chunk: Buffer) => {
      if (!this.ndi || this.stopping) return;
      this.frameBuf = Buffer.concat([this.frameBuf, chunk]);
      while (this.frameBuf.length >= frameBytes) {
        const frame = this.frameBuf.subarray(0, frameBytes);
        this.frameBuf = this.frameBuf.subarray(frameBytes);
        try {
          // NDI sync send 후에도 안전하게 독립 버퍼로 복사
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
              line: `[${this.id}] NDI 프레임 송출 중 — OBS에서 "${this.ndiName}" 검색`,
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
      if (this.stopping || this.authFailed) return;
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg spawn 오류: ${err.message}`,
      });
      this.killChildren();
      this.scheduleReconnect(3000);
    });

    this.ffProc.on('exit', (code) => {
      if (this.stopping || this.authFailed) return;
      const hint = /Library not loaded|dyld/i.test(stderrBuf)
        ? ' (dyld — 정적 ffmpeg 재배포 필요)'
        : !sawStream
          ? ' (아직 게시 스트림 없음 또는 읽기 실패)'
          : '';
      this.onEvent({
        type: 'log',
        line: `[${this.id}] ffmpeg 종료 code=${code}${hint}`,
      });
      this.killChildren();
      this.scheduleReconnect(sawStream ? 2000 : 1500);
    });
  }

  /** MediaMTX API로 게시 수신 비트레이트(kbps) 갱신 */
  private async refreshBitrateFromMediamtx(pathName: string): Promise<void> {
    if (!pathName || this.stopping) return;
    try {
      const res = await fetch(`http://127.0.0.1:9997/v3/paths/get/${encodeURIComponent(pathName)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { bytesReceived?: number; inboundBytes?: number };
      const bytes = Number(data.bytesReceived ?? data.inboundBytes ?? 0);
      const now = Date.now();
      if (this.lastPathBytesAt > 0 && bytes >= this.lastPathBytes) {
        const elapsed = Math.max(1, now - this.lastPathBytesAt);
        const bitrateKbps = Math.round(((bytes - this.lastPathBytes) * 8) / elapsed);
        if (bitrateKbps >= 0) {
          this.stats = { ...this.stats, bitrateKbps };
          this.onEvent({ type: 'stats', stats: this.stats });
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
    this.killChildren();
    this.onEvent({ type: 'auth_failed', message: line.slice(0, 200) });
    this.onEvent({ type: 'led', led: 'auth_failed' });
  }
}
