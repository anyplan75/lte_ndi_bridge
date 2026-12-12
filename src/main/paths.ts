import fs from 'fs';
import path from 'path';
import { app } from 'electron';

export function isDev(): boolean {
  return !app.isPackaged;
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
  if (process.platform === 'win32') {
    candidates.push(path.join(v, 'bin', `${name}.exe`));
  } else {
    candidates.push(path.join(v, 'bin', name));
  }
  // 개발 중 시스템 경로 보조
  if (process.platform === 'darwin') {
    candidates.push(`/opt/homebrew/bin/${name}`);
    candidates.push(`/usr/local/bin/${name}`);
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
