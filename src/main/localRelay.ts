import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import { directConfigPath, resolveBinary } from './paths';

/**
 * Direct 모드용 로컬 MediaMTX 프로세스.
 * vendor/darwin|win32/bin/mediamtx 가 있어야 합니다.
 */
export class LocalRelay {
  private proc: ChildProcess | null = null;

  get running(): boolean {
    return !!this.proc && this.proc.exitCode === null;
  }

  start(): { ok: boolean; error?: string } {
    if (this.running) return { ok: true };
    const bin = resolveBinary('mediamtx');
    if (!bin) {
      return {
        ok: false,
        error: '로컬 MediaMTX가 없습니다. scripts/install-vendor.sh 를 실행하세요.',
      };
    }
    const cfg = directConfigPath();
    if (!fs.existsSync(cfg)) {
      return { ok: false, error: `Direct 설정 파일이 없습니다: ${cfg}` };
    }
    this.proc = spawn(bin, [cfg], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });
    this.proc.stdout?.on('data', () => undefined);
    this.proc.stderr?.on('data', () => undefined);
    this.proc.on('exit', () => {
      this.proc = null;
    });
    return { ok: true };
  }

  stop(): void {
    if (!this.proc) return;
    try {
      this.proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    this.proc = null;
  }
}
