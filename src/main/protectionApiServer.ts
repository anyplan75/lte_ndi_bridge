/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * 브리지 기기의 보호 API (티켓 교환·헬스·카탈로그·릴레이 엔드포인트).
 * Direct 송출에는 필요 없고, Relay QR 자격 증명 분리용입니다.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { DEVICE_COMPANIES, DEVICE_PRODUCTS } from '../shared/deviceCatalog';
import { PROTECTION_API_DEFAULT_PORT } from '../shared/apiTypes';
import { getTicketPublic, redeemRelayTicket } from '../shared/relayTicket';
import type { RelayEndpointInfo } from '../shared/apiTypes';

export type RelayEndpointProvider = () => RelayEndpointInfo;

export class ProtectionApiServer {
  private server: http.Server | null = null;
  private port = PROTECTION_API_DEFAULT_PORT;

  constructor(private readonly getRelayEndpoint: RelayEndpointProvider) {}

  get listeningPort(): number {
    return this.port;
  }

  get isListening(): boolean {
    return !!this.server?.listening;
  }

  start(preferredPort = PROTECTION_API_DEFAULT_PORT): Promise<number> {
    if (this.server?.listening) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handle(req, res));
      server.on('error', reject);
      server.listen(preferredPort, '0.0.0.0', () => {
        this.server = server;
        const addr = server.address() as AddressInfo;
        this.port = addr.port;
        resolve(this.port);
      });
    });
  }

  stop(): void {
    this.server?.close();
    this.server = null;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    cors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/v1/health') {
        json(res, 200, { ok: true, service: 'lte-ndi-protection' });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/v1/relay/endpoints') {
        json(res, 200, this.getRelayEndpoint());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/v1/catalog/devices') {
        json(res, 200, {
          version: 'bundled',
          updatedAtMs: Date.now(),
          companies: DEVICE_COMPANIES,
          products: DEVICE_PRODUCTS,
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/v1/qr/redeem') {
        void readBody(req).then((body) => {
          let ticketId = '';
          try {
            ticketId = String((JSON.parse(body) as { ticketId?: string }).ticketId || '');
          } catch {
            ticketId = '';
          }
          const redeemed = ticketId ? redeemRelayTicket(ticketId) : null;
          if (!redeemed) {
            json(res, 404, { error: 'ticket_invalid_or_expired' });
            return;
          }
          json(res, 200, redeemed);
        });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/v1/qr/ticket/')) {
        const id = url.pathname.split('/').pop() || '';
        const t = getTicketPublic(id);
        if (!t) {
          json(res, 404, { error: 'not_found' });
          return;
        }
        json(res, 200, t);
        return;
      }
      json(res, 404, { error: 'not_found' });
    } catch (e) {
      json(res, 500, { error: 'server_error', message: e instanceof Error ? e.message : String(e) });
    }
  }
}

function cors(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function json(res: http.ServerResponse, code: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
