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

export async function detectNetwork(publicIpHint: string | null): Promise<NetworkHints> {
  const ifaces = os.networkInterfaces();
  let lanIp: string | null = null;
  let tailscaleIp: string | null = null;

  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const n of list) {
      if (n.family !== 'IPv4' || n.internal) continue;
      if (isTailscale(n.address)) tailscaleIp = tailscaleIp || n.address;
      else if (isPrivateLan(n.address)) lanIp = lanIp || n.address;
    }
  }

  // Tailscale CLI 보조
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
