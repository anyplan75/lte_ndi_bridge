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

/** Tailscale / CGNAT / 일부 셀룰러 — LAN QR에 넣으면 아이폰이 못 닿는 경우가 많음 */
function isTailscaleOrCgnat(ip: string): boolean {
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
    n.includes('llw') ||
    n.includes('ap1') ||
    n === 'bridge0' ||
    n.startsWith('bridge')
  );
}

/** macOS: networksetup 으로 Wi‑Fi 디바이스명 (보통 en0 맥북 / en1 맥미니) */
async function wifiIfaceNames(): Promise<Set<string>> {
  const out = new Set<string>();
  if (process.platform !== 'darwin') return out;
  try {
    const { stdout } = await execFileAsync('networksetup', ['-listallhardwareports'], {
      timeout: 2000,
    });
    const blocks = stdout.split(/\n\n+/);
    for (const block of blocks) {
      if (!/Hardware Port:\s*Wi-?Fi/i.test(block)) continue;
      const m = block.match(/Device:\s*(\S+)/i);
      if (m?.[1]) out.add(m[1].toLowerCase());
    }
  } catch {
    /* ignore */
  }
  return out;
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
      return null;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * LAN 광고용 점수.
 * 우선: 기본 라우트 · Wi‑Fi · 192.168.
 * 감점: 가상망 · Hyper-V 172.31 · Thunderbolt/브릿지 · 100.x 는 LAN 후보에서 제외.
 */
function scoreLanCandidate(
  ip: string,
  ifaceName: string,
  defaultIface: string | null,
  wifiIfaces: Set<string>
): number {
  let score = 0;
  if (ip.startsWith('192.168.')) score += 100;
  else if (ip.startsWith('10.')) score += 70;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 40; // 실제 Wi‑Fi일 수 있음(맥북 172.30 등)
  else score += 20;

  if (isVirtualIface(ifaceName)) score -= 100;
  // Windows Default Switch
  if (/^172\.31\./.test(ip)) score -= 60;

  const lower = ifaceName.toLowerCase();
  if (defaultIface && lower === defaultIface.toLowerCase()) score += 80;
  if (wifiIfaces.has(lower)) score += 70;

  // Thunderbolt / 도킹 이더넷은 Wi‑Fi·기본라우트보다 낮게
  if (/^en(2|3|8|9|1[0-9])$/.test(lower) && !wifiIfaces.has(lower)) score -= 15;
  if (lower === 'eth0' && !wifiIfaces.has(lower)) score += 5;

  return score;
}

export async function detectNetwork(publicIpHint: string | null): Promise<NetworkHints> {
  const ifaces = os.networkInterfaces();
  let tailscaleIp: string | null = null;
  const defaultIface = await defaultRouteIface();
  const wifiIfaces = await wifiIfaceNames();
  const lanCandidates: { ip: string; name: string; score: number }[] = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    for (const n of list) {
      const v4 = n.family === 'IPv4' || (n.family as unknown) === 4;
      if (!v4 || n.internal) continue;
      // 100.x 는 LAN 이 아님 — Tailscale/CGNAT 전용 (QR LAN에 넣지 않음)
      if (isTailscaleOrCgnat(n.address)) {
        tailscaleIp = tailscaleIp || n.address;
        continue;
      }
      if (isPrivateLan(n.address)) {
        lanCandidates.push({
          ip: n.address,
          name,
          score: scoreLanCandidate(n.address, name, defaultIface, wifiIfaces),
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
      if (ip && isTailscaleOrCgnat(ip)) tailscaleIp = ip;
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
