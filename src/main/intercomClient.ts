/**
 * 스마트인터컴 게스트 입장 — 기존 앱과 같은 절차.
 * POST /api/join-token { inviteSecret } → Socket.IO room:join → caption:text 수신.
 * 음성(WebRTC)·마이크는 쓰지 않고 메시지만 받습니다.
 */
import { io, type Socket } from 'socket.io-client';
import { intercomJoinSpec } from '../shared/intercomJoin';
import type { IntercomAffiliation, IntercomFloatMessage } from '../shared/types';
import { loadIntercomSignalingUrl } from './intercomSecrets';

export interface IntercomJoinInput {
  nickname: string;
  affiliation: IntercomAffiliation;
  inviteSecret: string;
}

type Handlers = {
  onStatus: (status: string) => void;
  onMessage: (msg: IntercomFloatMessage) => void;
};

export class IntercomClient {
  private socket: Socket | null = null;
  private stopped = true;

  constructor(private readonly handlers: Handlers) {}

  async start(input: IntercomJoinInput): Promise<void> {
    this.stop();
    this.stopped = false;
    const nickname = input.nickname.trim();
    const secret = input.inviteSecret.trim();
    if (secret.length < 4) {
      this.handlers.onStatus('초대 비밀번호를 입력하세요 (4자 이상)');
      return;
    }
    if (!nickname) {
      this.handlers.onStatus('이름을 입력하세요');
      return;
    }
    const serverUrl = loadIntercomSignalingUrl();
    if (!serverUrl) {
      this.handlers.onStatus('인터컴 서버 주소가 없습니다. secrets/intercom.json 을 확인하세요');
      return;
    }

    this.handlers.onStatus('인터컴 입장 중…');
    const tokenRes = await fetch(`${serverUrl}/api/join-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteSecret: secret }),
      signal: AbortSignal.timeout(12000),
    });
    const tokenBody = (await tokenRes.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      roomId?: string;
      message?: string;
    };
    if (!tokenRes.ok || !tokenBody.token || !tokenBody.roomId) {
      this.handlers.onStatus(tokenBody.message || '입장 티켓을 받지 못했습니다 (초대 비밀번호 확인)');
      return;
    }

    const spec = intercomJoinSpec(input.affiliation);
    const socket = io(serverUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
    });
    this.socket = socket;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('서버 연결 시간 초과')), 12000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    if (this.stopped) return;

    const ack = await new Promise<{ ok: boolean; message?: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('입장 응답 시간 초과')), 12000);
      socket.emit(
        'room:join',
        {
          roomId: String(tokenBody.roomId).trim().toUpperCase(),
          nickname,
          role: spec.role,
          channel: spec.channel,
          joinToken: tokenBody.token,
          branchPath: spec.branchPath,
        },
        (res: { ok: boolean; message?: string }) => {
          clearTimeout(timer);
          resolve(res || { ok: false, message: '입장 응답 없음' });
        },
      );
    });
    if (this.stopped) return;
    if (!ack.ok) {
      this.handlers.onStatus(ack.message || '입장에 실패했습니다');
      this.stop();
      return;
    }

    this.handlers.onStatus(`인터컴 연결 · ${nickname} · ${spec.label}`);
    socket.on('caption:text', (payload: { nickname?: string; text?: string; interim?: boolean }) => {
      const text = (payload?.text || '').trim();
      if (!text) return;
      this.handlers.onMessage({
        nickname: (payload.nickname || '인터컴').trim(),
        text,
        at: Date.now(),
      });
    });
    socket.on('macro:event', (payload: { nickname?: string; label?: string }) => {
      const text = (payload?.label || '').trim();
      if (!text) return;
      this.handlers.onMessage({
        nickname: (payload.nickname || '인터컴').trim(),
        text,
        at: Date.now(),
      });
    });
    socket.on('disconnect', () => {
      if (!this.stopped) this.handlers.onStatus('인터컴 연결 끊김 · 재연결 대기');
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.socket) {
      try {
        this.socket.emit('room:leave');
      } catch {
        /* ignore */
      }
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
