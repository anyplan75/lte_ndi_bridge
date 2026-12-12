import { ChildProcess, spawn } from 'child_process';
import type { ChannelId, ChannelLed, ChannelStats, LatencyMs } from '../shared/types';
import { resolveBinary } from './paths';

export type RunnerEvent =
  | { type: 'led'; led: ChannelLed }
  | { type: 'stats'; stats: ChannelStats }
  | { type: 'auth_failed'; message: string }
  | { type: 'log'; line: string };

/**
 * SRT → (mpegts) → ffmpeg → NDI 이름표로 송출.
 * NDI muxer가 없는 ffmpeg면 null 출력으로 수신·통계만 유지하고,
 * 가능하면 시스템/vendor ffmpeg의 NDI 경로를 씁니다.
 */
export class ChannelRunner {
  private srtProc: ChildProcess | null = null;
  private ffProc: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private authFailed = false;
  private udpPort: number;
  private stats: ChannelStats = { resolution: '—', fps: 0, bitrateKbps: 0 };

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
      this.onEvent({ type: 'log', line: `[${this.id}] ffmpeg 없음 — vendor 설치 필요` });
      this.scheduleReconnect(3000);
      return;
    }

    // SRT 수신: ffmpeg에 srt가 있으면 직접, 없으면 srt-live-transmit → UDP
    const ffHasSrt = this.ffmpegSupportsSrt(ffmpeg);
    let inputArgs: string[];

    if (ffHasSrt) {
      inputArgs = ['-fflags', 'nobuffer', '-flags', 'low_delay', '-i', readUrl];
      this.spawnFfmpeg(ffmpeg, inputArgs);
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
      if (/auth|401|reject|forbidden|denied/i.test(line)) {
        this.markAuthFailed(line);
      }
    });
    this.srtProc.on('exit', (code) => {
      if (this.stopping || this.authFailed) return;
      this.onEvent({ type: 'log', line: `[${this.id}] srt-live-transmit 종료 code=${code}` });
      this.killChildren();
      this.scheduleReconnect(2000);
    });

    // UDP가 열릴 시간을 짧게 줌
    setTimeout(() => {
      if (this.stopping || this.authFailed) return;
      inputArgs = ['-fflags', 'nobuffer', '-flags', 'low_delay', '-i', `udp://127.0.0.1:${this.udpPort}`];
      this.spawnFfmpeg(ffmpeg, inputArgs);
    }, 400);
  }

  private ffmpegSupportsSrt(ffmpeg: string): boolean {
    try {
      const { spawnSync } = require('child_process') as typeof import('child_process');
      const r = spawnSync(ffmpeg, ['-hide_banner', '-protocols'], { encoding: 'utf8', timeout: 5000 });
      const out = `${r.stdout || ''}\n${r.stderr || ''}`;
      return /\bsrt\b/i.test(out);
    } catch {
      return false;
    }
  }

  private spawnFfmpeg(ffmpeg: string, inputArgs: string[]): void {
    // NDI muxer 있으면 사용, 없으면 null로 수신·통계만
    const hasNdi = this.ffmpegHasNdi(ffmpeg);
    const outputArgs = hasNdi
      ? ['-c', 'copy', '-f', 'libndi_newtek', '-y', this.ndiName]
      : ['-an', '-f', 'null', '-'];

    const args = [
      '-hide_banner',
      '-loglevel',
      'info',
      ...inputArgs,
      ...outputArgs,
    ];

    this.ffProc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.onEvent({ type: 'led', led: 'reconnecting' });

    let sawStream = false;
    this.ffProc.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString();
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (/401|Unauthorized|authentication failed|auth/i.test(line)) {
          this.markAuthFailed(line);
          return;
        }
        const stats = parseFfmpegStats(line);
        if (stats) {
          this.stats = { ...this.stats, ...stats };
          this.onEvent({ type: 'stats', stats: this.stats });
          const fps = stats.fps ?? 0;
          const br = stats.bitrateKbps ?? 0;
          if (!sawStream && (fps > 0 || br > 0 || (stats.resolution && stats.resolution !== '—'))) {
            sawStream = true;
            this.onEvent({ type: 'led', led: 'streaming' });
          }
        }
        // 입력 열림
        if (/Video:|Stream #0/.test(line) && !sawStream) {
          sawStream = true;
          this.onEvent({ type: 'led', led: 'streaming' });
          const res = /,\s*(\d{2,5}x\d{2,5})/.exec(line);
          if (res) {
            this.stats = { ...this.stats, resolution: res[1] };
            this.onEvent({ type: 'stats', stats: this.stats });
          }
        }
      }
    });

    this.ffProc.on('exit', (code) => {
      if (this.stopping || this.authFailed) return;
      this.onEvent({ type: 'log', line: `[${this.id}] ffmpeg 종료 code=${code}` });
      this.killChildren();
      this.scheduleReconnect(2000);
    });
  }

  private ffmpegHasNdi(ffmpeg: string): boolean {
    try {
      const { spawnSync } = require('child_process') as typeof import('child_process');
      const r = spawnSync(ffmpeg, ['-hide_banner', '-muxers'], { encoding: 'utf8', timeout: 5000 });
      return /libndi/i.test(`${r.stdout || ''}\n${r.stderr || ''}`);
    } catch {
      return false;
    }
  }

  private markAuthFailed(line: string): void {
    this.authFailed = true;
    this.killChildren();
    this.onEvent({ type: 'auth_failed', message: line.slice(0, 200) });
    this.onEvent({ type: 'led', led: 'auth_failed' });
  }
}

function parseFfmpegStats(line: string): Partial<ChannelStats> | null {
  // frame= 123 fps=30.0 ... bitrate=2500.5kbits/s
  if (!/fps=/.test(line) && !/bitrate=/.test(line)) return null;
  const out: Partial<ChannelStats> = {};
  const fps = /fps=\s*([\d.]+)/.exec(line);
  if (fps) out.fps = Math.round(parseFloat(fps[1]) * 10) / 10;
  const br = /bitrate=\s*([\d.]+)kbits\/s/.exec(line);
  if (br) out.bitrateKbps = Math.round(parseFloat(br[1]));
  return out;
}
