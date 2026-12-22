/**
 * 스마트인터컴 게스트 입장 — 기존 앱과 같은 절차.
 * POST /api/join-token { inviteSecret } → Socket.IO room:join → caption:text 수신.
 * 음성(WebRTC)·마이크는 쓰지 않고 메시지만 받습니다.
 * 같은 비밀번호 방이 여러 개면 목록을 돌려 고르게 합니다.
 */
import { io, type Socket } from 'socket.io-client';
import { INTERCOM_AFFILIATIONS, intercomJoinSpec } from '../shared/intercomJoin';
import type { IntercomAffiliation, IntercomFloatMessage } from '../shared/types';
import { loadIntercomSignalingUrl } from './intercomSecrets';

export interface IntercomJoinInput {
  nickname: string;
  affiliation: IntercomAffiliation;
  inviteSecret: string;
  roomId?: string;
}

export interface IntercomRoomChoice {
  roomId: string;
}

type Handlers = {
  onStatus: (status: string) => void;
  onMessage: (msg: IntercomFloatMessage) => void;
  onNeedRoom?: (rooms: IntercomRoomChoice[]) => void;
};

export class IntercomClient {
  private socket: Socket | null = null;
  private stopped = true;

  constructor(private readonly handlers: Handlers) {}

  async start(input: IntercomJoinInput): Promise<void> {
    this.stop();
    this.stopped = false;
    const nickname = input.nickname.trim() || 'NDI';
    const secret = input.inviteSecret.trim();
    if (secret.length < 4) {
      this.handlers.onStatus('초대 비밀번호를 입력하세요 (4자 이상)');
      return;
    }
    const serverUrl = loadIntercomSignalingUrl();
    if (!serverUrl) {
      this.handlers.onStatus('인터컴 서버 주소가 없습니다. secrets/intercom.json 을 확인하세요');
      return;
    }

    this.handlers.onStatus('인터컴 입장 중…');
    const payload: { inviteSecret: string; roomId?: string } = { inviteSecret: secret };
    const picked = (input.roomId || '').trim().toUpperCase();
    if (picked) payload.roomId = picked;
    const tokenRes = await fetch(`${serverUrl}/api/join-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const tokenBody = (await tokenRes.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      roomId?: string;
      message?: string;
      code?: string;
      rooms?: Array<{ roomId?: string }>;
    };
    if (tokenRes.status === 409 && tokenBody.code === 'invite_overlap') {
      const rooms = (tokenBody.rooms || [])
        .map((r) => String(r.roomId || '').trim().toUpperCase())
        .filter(Boolean)
        .map((roomId) => ({ roomId }));
      this.handlers.onNeedRoom?.(rooms);
      this.handlers.onStatus(tokenBody.message || '같은 비밀번호의 방이 여러 개입니다. 목록에서 고르세요');
      return;
    }
    if (!tokenRes.ok || !tokenBody.token || !tokenBody.roomId) {
      this.handlers.onStatus(tokenBody.message || '입장 티켓을 받지 못했습니다 (초대 비밀번호 확인)');
      return;
    }

    const affiliation = INTERCOM_AFFILIATIONS.some((o) => o.id === input.affiliation)
      ? input.affiliation
      : 'crew-video';
    const spec = intercomJoinSpec(affiliation);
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
    socket.on('caption:text', (cap: { nickname?: string; text?: string; interim?: boolean }) => {
      const text = (cap?.text || '').trim();
      if (!text) return;
      this.handlers.onMessage({
        nickname: (cap.nickname || '인터컴').trim(),
        text,
        at: Date.now(),
      });
    });
    socket.on('macro:event', (macro: { nickname?: string; label?: string }) => {
      const text = (macro?.label || '').trim();
      if (!text) return;
      this.handlers.onMessage({
        nickname: (macro.nickname || '인터컴').trim(),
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
