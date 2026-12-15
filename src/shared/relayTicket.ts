/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * Relay QR용 단기 티켓 — 장기 구독 토큰을 QR에 넣지 않기 위함.
 */
import crypto from 'crypto';
import type { RedeemTicketResponse, RelayTicket } from './apiTypes';

export interface TicketRecord {
  ticket: RelayTicket;
  /** 실제 MediaMTX에 쓸 자격 (QR/디스크에 안 넣음) */
  tenantId: string;
  publishPass: string;
  redeemed: boolean;
}

const store = new Map<string, TicketRecord>();

const DEFAULT_TTL_MS = 30 * 60 * 1000;

export function mintRelayTicket(opts: {
  redeemBaseUrl: string;
  host: string;
  srtPort: number;
  rtmpPort: number;
  path: string;
  protocol: 'srt' | 'rtmp';
  latencyMs: number;
  tenantId: string;
  publishPass: string;
  ttlMs?: number;
}): TicketRecord {
  pruneExpired();
  const ticketId = crypto.randomBytes(16).toString('hex');
  const expiresAtMs = Date.now() + (opts.ttlMs ?? DEFAULT_TTL_MS);
  const ticket: RelayTicket = {
    ticketId,
    expiresAtMs,
    redeemBaseUrl: opts.redeemBaseUrl.replace(/\/$/, ''),
    host: opts.host,
    srtPort: opts.srtPort,
    rtmpPort: opts.rtmpPort,
    path: opts.path,
    protocol: opts.protocol,
    latencyMs: opts.latencyMs,
  };
  const rec: TicketRecord = {
    ticket,
    tenantId: opts.tenantId,
    publishPass: opts.publishPass,
    redeemed: false,
  };
  store.set(ticketId, rec);
  return rec;
}

export function redeemRelayTicket(ticketId: string): RedeemTicketResponse | null {
  pruneExpired();
  const rec = store.get(ticketId);
  if (!rec) return null;
  if (Date.now() > rec.ticket.expiresAtMs) {
    store.delete(ticketId);
    return null;
  }
  rec.redeemed = true;
  const { ticket, tenantId, publishPass } = rec;
  const latency = ticket.latencyMs;
  if (ticket.protocol === 'srt') {
    const streamid = `publish:${ticket.path}:${tenantId}:${publishPass}`;
    const srtUrl = `srt://${ticket.host}:${ticket.srtPort}?streamid=${encodeURIComponent(streamid)}&latency=${latency}&mode=caller`;
    return { srtUrl, streamid, path: ticket.path, expiresAtMs: ticket.expiresAtMs };
  }
  const rtmpUrl = `rtmp://${ticket.host}:${ticket.rtmpPort}/${ticket.path}?user=${encodeURIComponent(tenantId)}&pass=${encodeURIComponent(publishPass)}`;
  return { rtmpUrl, path: ticket.path, expiresAtMs: ticket.expiresAtMs };
}

export function getTicketPublic(ticketId: string): RelayTicket | null {
  pruneExpired();
  return store.get(ticketId)?.ticket ?? null;
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [id, rec] of store) {
    if (now > rec.ticket.expiresAtMs) store.delete(id);
  }
}
