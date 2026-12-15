import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { app } from 'electron';

/** 소스 트리에서 실행 중인지 (vendor·relay 경로용). 패키지되지 않은 electron . 포함. */
export function isDev(): boolean {
  return !app.isPackaged;
}

/**
 * Vite 개발 서버(5173)를 쓸지.
 * `npm start`는 프로덕션 렌더러를 쓰므로 false.
 * `npm run dev`만 LTE_NDI_VITE=1 로 true.
 */
export function useViteDevServer(): boolean {
  return process.env.LTE_NDI_VITE === '1';
}

export function projectRoot(): string {
  if (isDev()) return path.join(__dirname, '..', '..');
  return path.join(process.resourcesPath);
}

export function vendorDir(): string {
  const plat = process.platform === 'win32' ? 'win32' : 'darwin';
  if (isDev()) return path.join(projectRoot(), 'vendor', plat);
  return path.join(process.resourcesPath, 'vendor');
}

/**
 * 바이너리가 실제로 실행되는지 확인.
 * Homebrew ffmpeg를 MAS에 넣으면 파일은 있어도 dyld Team ID로 바로 죽음 → 후보에서 제외.
 * mediamtx는 `--version`(단축 `-version` 불가).
 */
function binaryRunnable(binPath: string, name: string): boolean {
  const argSets = name === 'mediamtx' ? [['--version'], ['-h']] : [['-version'], ['--version']];
  for (const args of argSets) {
    try {
      const r = spawnSync(binPath, args, {
        encoding: 'utf8',
        timeout: 8000,
        env: { ...process.env },
      });
      const err = `${r.stderr || ''}${r.stdout || ''}`;
      if (/Library not loaded|dyld|image not found/i.test(err)) return false;
      if (r.error) continue;
      // mediamtx --version → 0, ffmpeg -version → 0
      if (typeof r.status === 'number' && r.status === 0) return true;
      // 일부 바이너리는 help를 stderr에 찍고 non-zero — dyld만 아니면 통과
      if (err.trim().length > 0 && !/unknown flag|Library not loaded/i.test(err)) {
        if (name === 'mediamtx' && /MediaMTX|mediamtx/i.test(err)) return true;
      }
    } catch {
      /* try next */
    }
  }
  return false;
}

export function resolveBinary(name: string): string | null {
  const candidates: string[] = [];
  const v = vendorDir();
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  candidates.push(path.join(v, 'bin', exe));
  // 패키지 옆·개발 트리·사용자 설치 폴더 (윈도우 portable이 vendor 없이 빌드된 경우 대비)
  try {
    const exeDir = path.dirname(app.getPath('exe'));
    candidates.push(path.join(exeDir, 'vendor', 'bin', exe));
    candidates.push(path.join(exeDir, 'resources', 'vendor', 'bin', exe));
    candidates.push(path.join(exeDir, exe));
  } catch {
    /* app not ready */
  }
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    if (local) {
      candidates.push(path.join(local, 'LTE-NDI-Bridge', 'vendor', 'bin', exe));
    }
    const home = process.env.USERPROFILE;
    if (home) {
      candidates.push(
        path.join(home, 'Dev', 'NDI_Bridge', 'lte_ndi_bridge', 'vendor', 'win32', 'bin', exe),
      );
    }
  } else if (process.platform === 'darwin') {
    // Homebrew는 개발 실행용 폴백. MAS 패키지 vendor가 우선(위 후보).
    candidates.push(`/opt/homebrew/bin/${name}`);
    candidates.push(`/usr/local/bin/${name}`);
    const home = process.env.HOME;
    if (home) {
      candidates.push(
        path.join(home, 'Dev', 'NDI_Bridge', 'lte_ndi_bridge', 'vendor', 'darwin', 'bin', name),
      );
    }
  }
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    // ffmpeg/mediamtx는 실행 가능해야 함. 심볼릭·깨진 dylib은 건너뜀.
    if (name === 'ffmpeg' || name === 'mediamtx' || name === 'srt-live-transmit') {
      if (!binaryRunnable(c, name)) continue;
    }
    return c;
  }
  return null;
}

export function directConfigPath(): string {
  if (isDev()) return path.join(projectRoot(), 'relay', 'mediamtx.direct.yml');
  return path.join(process.resourcesPath, 'relay', 'mediamtx.direct.yml');
}

export function ndiLibPath(): string | null {
  const v = path.join(vendorDir(), 'lib', process.platform === 'win32' ? 'Processing.NDI.Lib.x64.dll' : 'libndi.dylib');
  if (fs.existsSync(v)) return v;
  if (process.platform === 'darwin' && fs.existsSync('/usr/local/lib/libndi.dylib')) {
    return '/usr/local/lib/libndi.dylib';
  }
  return null;
}
