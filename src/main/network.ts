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

/**
 * LAN 광고용 점수. 192.168 > 10.x > 기타 사설 > 172.16–31(가상망에 자주 씀).
 * 가상 인터페이스는 크게 감점.
 */
function scoreLanCandidate(ip: string, ifaceName: string): number {
  let score = 0;
  if (ip.startsWith('192.168.')) score += 100;
  else if (ip.startsWith('10.')) score += 70;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 15;
  else score += 40;

  if (isVirtualIface(ifaceName)) score -= 80;
  // Windows Default Switch / 내부망
  if (/^172\.31\./.test(ip)) score -= 40;
  if (/^172\.1[6-9]\.|^172\.2\d\./.test(ip) && isVirtualIface(ifaceName)) score -= 20;
  return score;
}

export async function detectNetwork(publicIpHint: string | null): Promise<NetworkHints> {
  const ifaces = os.networkInterfaces();
  let tailscaleIp: string | null = null;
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
          score: scoreLanCandidate(n.address, name),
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
