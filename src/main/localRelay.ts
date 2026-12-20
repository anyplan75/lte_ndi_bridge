import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import { directConfigPath, resolveBinary } from './paths';

/**
 * Direct 모드용 로컬 MediaMTX 프로세스.
 * vendor/darwin|win32/bin/mediamtx 가 있어야 합니다.
 * 이미 1935가 LISTEN 중이면(외부 start-direct-mediamtx.sh / 다른 인스턴스)
 * 스폰하지 않고 채택합니다 — MAS 샌드박스에서 바이너리 실행이 막혀도 Direct QR이 동작합니다.
 */
export class LocalRelay {
  private proc: ChildProcess | null = null;
  /** 우리가 spawn 한 프로세스만 stop 시 종료 */
  private owned = false;

  get running(): boolean {
    return (!!this.proc && this.proc.exitCode === null) || this.adopted;
  }

  private adopted = false;

  /** TCP 포트가 열려 있으면 true */
  private async portOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (ok: boolean) => {
        try {
          socket.destroy();
        } catch {
          /* ignore */
        }
        resolve(ok);
      };
      socket.setTimeout(800);
      socket.on('connect', () => done(true));
      socket.on('timeout', () => done(false));
      socket.on('error', () => done(false));
    });
  }

  /**
   * Bridge는 path ready·비트레이트를 127.0.0.1:9997 API로 본다.
   * Homebrew MediaMTX 기본값은 api:false 라서 1935만 열려 있으면
   * 채택 후 「신호 대기」에 영원히 멈춘다 — 채택 전에 API를 확인한다.
   */
  private async apiReachable(): Promise<boolean> {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 800);
      const res = await fetch('http://127.0.0.1:9997/v3/paths/list', { signal: ac.signal });
      clearTimeout(t);
      return res.ok;
    } catch {
      return false;
    }
  }

  private readonly adoptApiMissingError =
    '외부 MediaMTX(:1935)는 있지만 API(:9997)가 꺼져 있습니다. Homebrew면 mediamtx.yml 에 api: true / apiAddress: 127.0.0.1:9997 후 brew services restart mediamtx. 또는 brew services stop mediamtx 뒤 scripts/start-direct-mediamtx.sh 를 쓰세요.';

  private async adoptExternal(): Promise<{ ok: boolean; error?: string }> {
    if (!(await this.apiReachable())) {
      this.adopted = false;
      return { ok: false, error: this.adoptApiMissingError };
    }
    this.adopted = true;
    this.owned = false;
    this.proc = null;
    return { ok: true };
  }

  async start(): Promise<{ ok: boolean; error?: string }> {
    if (this.proc && this.proc.exitCode === null) return { ok: true };

    // 외부 MediaMTX(스크립트·다른 브리지) 이미 기동 → API 확인 후 채택
    if (await this.portOpen(1935)) {
      return this.adoptExternal();
    }

    const bin = resolveBinary('mediamtx');
    if (!bin) {
      return {
        ok: false,
        error:
          '로컬 MediaMTX가 없습니다. scripts/install-vendor.sh 후 Direct를 다시 시작하거나, scripts/start-direct-mediamtx.sh 로 외부 MediaMTX를 켜세요.',
      };
    }
    const cfg = directConfigPath();
    if (!fs.existsSync(cfg)) {
      return { ok: false, error: `Direct 설정 파일이 없습니다: ${cfg}` };
    }
    try {
      this.proc = spawn(bin, [cfg], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 샌드박스 등으로 spawn 실패 시 포트·API 재확인
      if (await this.portOpen(1935)) {
        return this.adoptExternal();
      }
      return {
        ok: false,
        error: `MediaMTX 시작 실패(${msg}). TestFlight/샌드박스면 scripts/start-direct-mediamtx.sh 로 외부 기동하세요.`,
      };
    }
    this.owned = true;
    this.adopted = false;
    this.proc.stdout?.on('data', () => undefined);
    this.proc.stderr?.on('data', () => undefined);
    this.proc.on('exit', () => {
      this.proc = null;
      this.owned = false;
    });

    // 기동 직후 포트 확인 (실패 시 오류)
    await new Promise((r) => setTimeout(r, 400));
    if (!(await this.portOpen(1935))) {
      // spawn 은 됐지만 바로 죽은 경우
      if (!this.proc || this.proc.exitCode !== null) {
        this.proc = null;
        this.owned = false;
        return {
          ok: false,
          error:
            'MediaMTX가 포트를 열지 못했습니다. 1935가 다른 프로세스에 점유됐는지 확인하거나 scripts/start-direct-mediamtx.sh 를 쓰세요.',
        };
      }
    }
    return { ok: true };
  }

  stop(): void {
    this.adopted = false;
    if (!this.owned || !this.proc) {
      this.proc = null;
      this.owned = false;
      return;
    }
    try {
      this.proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    this.proc = null;
    this.owned = false;
  }
}
