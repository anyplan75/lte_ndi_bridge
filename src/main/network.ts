import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { NetworkHints } from '../shared/types';

const execFileAsync = promisify(execFile);

function isPrivateLan(ip: string): boolean {
  return (
    ip.startsWith('192.168.') ||
    ip.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  );
}

function isTailscale(ip: string): boolean {
  return ip.startsWith('100.');
}

/** Hyper-V / Docker / WSL / 가상 스위치 — 아이폰 Wi‑Fi에서 보통 도달 불가 */
function isVirtualIface(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n.includes('vethernet') ||
    n.includes('hyper-v') ||
    n.includes('docker') ||
    n.includes('wsl') ||
    n.includes('vmware') ||
    n.includes('virtualbox') ||
    n.includes('vbox') ||
    n.includes('virbr') ||
    n.includes('br-') ||
    n.includes('utun') ||
    n.includes('awdl') ||
    n.includes('llw')
  );
}

/** macOS/Linux: 기본 게이트웨이 인터페이스 (아이폰이 쓰는 실제 출구) */
async function defaultRouteIface(): Promise<string | null> {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('route', ['-n', 'get', 'default'], {
        timeout: 2000,
      });
      const m = stdout.match(/interface:\s*(\S+)/i);
      return m?.[1] ?? null;
    }
    if (process.platform === 'linux') {
      const { stdout } = await execFileAsync('ip', ['route', 'show', 'default'], {
        timeout: 2000,
      });
      const m = stdout.match(/\bdev\s+(\S+)/);
      return m?.[1] ?? null;
    }
    if (process.platform === 'win32') {
      // Get-NetRoute 대신 route print 의 0.0.0.0 첫 행 — 복잡하므로 생략(점수만 사용)
      return null;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * LAN 광고용 점수. 192.168 > 10.x > 기타 사설 > 172.16–31(가상망에 자주 씀).
 * 가상 인터페이스는 크게 감점. 기본 라우트·en0 가산.
 */
function scoreLanCandidate(
  ip: string,
  ifaceName: string,
  defaultIface: string | null
): number {
  let score = 0;
  if (ip.startsWith('192.168.')) score += 100;
  else if (ip.startsWith('10.')) score += 70;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 15;
  else score += 40;

  if (isVirtualIface(ifaceName)) score -= 80;
  // Windows Default Switch / 내부망
  if (/^172\.31\./.test(ip)) score -= 40;
  if (/^172\.1[6-9]\.|^172\.2\d\./.test(ip) && isVirtualIface(ifaceName)) score -= 20;

  const lower = ifaceName.toLowerCase();
  if (defaultIface && lower === defaultIface.toLowerCase()) score += 50;
  // Mac mini: 유선 en0 를 Wi‑Fi en1 보다 살짝 선호 (둘 다 192.168일 때)
  if (lower === 'en0') score += 8;
  if (lower === 'eth0') score += 8;

  return score;
}

export async function detectNetwork(publicIpHint: string | null): Promise<NetworkHints> {
  const ifaces = os.networkInterfaces();
  let tailscaleIp: string | null = null;
  const defaultIface = await defaultRouteIface();
  const lanCandidates: { ip: string; name: string; score: number }[] = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    for (const n of list) {
      // Node 18+: family may be number 4
      const v4 = n.family === 'IPv4' || (n.family as unknown) === 4;
      if (!v4 || n.internal) continue;
      if (isTailscale(n.address)) {
        tailscaleIp = tailscaleIp || n.address;
        continue;
      }
      if (isPrivateLan(n.address)) {
        lanCandidates.push({
          ip: n.address,
          name,
          score: scoreLanCandidate(n.address, name, defaultIface),
        });
      }
    }
  }

  lanCandidates.sort((a, b) => b.score - a.score);
  const lanIp = lanCandidates.length > 0 ? lanCandidates[0].ip : null;

  if (!tailscaleIp) {
    try {
      const { stdout } = await execFileAsync('tailscale', ['ip', '-4'], { timeout: 2000 });
      const ip = stdout.trim().split(/\s+/)[0];
      if (ip && isTailscale(ip)) tailscaleIp = ip;
    } catch {
      /* Tailscale 없음 */
    }
  }

  return {
    lanIp,
    tailscaleIp,
    publicIp: publicIpHint,
  };
}
