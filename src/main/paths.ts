import fs from 'fs';
import path from 'path';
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
    if (fs.existsSync(c)) return c;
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
