import {
  companyIdForDevice,
  connectionFromPreset,
  migrateConnections,
  type BridgeConnection,
  type DeviceTypeId,
} from '../shared/devicePresets';
import {
  AppSettings,
  BridgeSnapshot,
  ChannelState,
  DEFAULT_SETTINGS,
  DEFAULT_RELAY,
  IntercomFloatMessage,
} from '../shared/types';
import { estimateDelayMs } from '../shared/intercomJoin';
import { buildConnectionUrls, buildUrls } from '../shared/urls';
import { ChannelRunner } from './channelRunner';
import { IntercomClient } from './intercomClient';
import { LocalRelay } from './localRelay';
import { preferNdiAdvertiseIp } from './ndiSend';
import { detectNetwork } from './network';
import { loginRelayAccount } from './relayLogin';

// electron-store CJS
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ElectronStore = require('electron-store') as new (opts?: object) => {
  store: Record<string, unknown>;
  set: (key: string, value: unknown) => void;
  get: (key: string) => unknown;
};

type Emit = (snap: BridgeSnapshot) => void;
/** 카드 JPEG만 가볍게 푸시 (전체 스냅샷 IPC 부담↓ · 연속 프리뷰) */
type EmitPreview = (channelId: string, jpeg: string) => void;

function emptyChannel(conn: BridgeConnection): ChannelState {
  return {
    id: conn.id,
    led: 'idle',
    stats: { resolution: '—', fps: 0, bitrateKbps: 0, delayMs: 0 },
    label: conn.label,
    deviceType: conn.deviceType,
    protocol: conn.protocol,
    path: conn.path,
    ndiName: conn.ndiName,
  };
}

export class BridgeController {
  private store: InstanceType<typeof ElectronStore>;
  private settings: AppSettings;
  private channels: Record<string, ChannelState> = {};
  private runners: Record<string, ChannelRunner> = {};
  private localRelay = new LocalRelay();
  private network: import('../shared/types').NetworkHints = {
    lanIp: null,
    tailscaleIp: null,
    publicIp: DEFAULT_RELAY.host,
  };
  private authBanner: string | null = null;
  private emit: Emit;
  private emitPreview: EmitPreview;
  /** 연결별 UDP 중계 포트 (SRT→UDP 폴백용) */
  private udpPorts = new Map<string, number>();
  private nextUdp = 5611;
  private intercom: IntercomClient;
  private intercomStatus = '';
  private intercomMessage: IntercomFloatMessage | null = null;
  private intercomRoomChoices: Array<{ roomId: string }> = [];
  private intercomPickedRoomId = '';

  constructor(emit: Emit, emitPreview: EmitPreview = () => undefined) {
    this.emit = emit;
    this.emitPreview = emitPreview;
    this.intercom = new IntercomClient({
      onStatus: (status) => {
        this.intercomStatus = status;
        this.push();
      },
      onMessage: (msg) => {
        this.intercomMessage = msg;
        this.push();
      },
      onNeedRoom: (rooms) => {
        this.intercomRoomChoices = rooms;
        this.push();
      },
    });
    this.store = new ElectronStore({
      name: 'lte-ndi-bridge-settings',
      defaults: DEFAULT_SETTINGS,
    });
    const raw = { ...DEFAULT_SETTINGS, ...this.store.store } as AppSettings & {
      ndiLiveu?: string;
      ndiVidiu?: string;
    };
    const rawList = Array.isArray(raw.connections) ? raw.connections : [];
    const rawHadPhone = rawList.some((item) => {
      if (!item || typeof item !== 'object') return false;
      const t = (item as { deviceType?: string }).deviceType;
      return t === 'iphone' || t === 'galaxy' || t === 'android-phone';
    });
    const connections = migrateConnections(raw.connections, {
      ndiLiveu: raw.ndiLiveu,
      ndiVidiu: raw.ndiVidiu,
    });
    // 기존 저장에 폰이 없었으면(방금 iPhone 주입) Cam Direct QR이 바로 뜨도록 선택
    let selectedConnectionId = raw.selectedConnectionId || connections[0]?.id;
    if (!rawHadPhone) {
      const phone = connections.find(
        (c) =>
          c.deviceType === 'iphone' || c.deviceType === 'galaxy' || c.deviceType === 'android-phone',
      );
      if (phone) selectedConnectionId = phone.id;
    } else if (!connections.some((c) => c.id === selectedConnectionId)) {
      selectedConnectionId = connections[0]?.id;
    }
    // 저장된 Direct → 외부 Relay 기본으로 이전(LAN Direct 제품 경로 제거)
    const mode =
      raw.mode === 'direct' ? 'relay-default' : raw.mode || DEFAULT_SETTINGS.mode;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      mode,
      connections,
      selectedConnectionId,
      running: false,
    };
    // 예전 저장: 테넌트만 있고 로그인 아이디가 없으면 테넌트를 아이디로 보여 줌
    if (!this.settings.loginId.trim() && this.settings.tenantId.trim()) {
      this.settings.loginId = this.settings.tenantId.trim();
    }
    delete (this.settings as { ndiLiveu?: string }).ndiLiveu;
    delete (this.settings as { ndiVidiu?: string }).ndiVidiu;
    for (const c of this.settings.connections) {
      this.channels[c.id] = emptyChannel(c);
    }
  }

  async init(): Promise<void> {
    this.network = await detectNetwork(DEFAULT_RELAY.host);
    this.persistSettings();
    this.push();
  }

  getSnapshot(): BridgeSnapshot {
    return {
      settings: this.settings,
      // JPEG data URL은 스냅샷에서 제외 — stats/log push마다 거대 문자열이 IPC를 막아
      // 전용 bridge:preview 연속 갱신이 스틸처럼 보이게 됨. UI는 onPreview만 사용.
      channels: this.channelsWithoutPreview(),
      network: this.network,
      urls: buildUrls(this.settings, this.network),
      authBanner: this.authBanner,
      localRelayRunning: this.localRelay.running,
      estimatedDelayMs: estimateDelayMs(this.settings.latencyMs),
      intercomStatus: this.intercomStatus,
      intercomMessage: this.intercomMessage,
      intercomRoomChoices: this.intercomRoomChoices,
    };
  }

  /** 스냅샷용: previewJpeg 제거 복사 */
  private channelsWithoutPreview(): BridgeSnapshot['channels'] {
    const out: BridgeSnapshot['channels'] = {};
    for (const [id, ch] of Object.entries(this.channels)) {
      if (ch.previewJpeg === undefined) {
        out[id] = ch;
        continue;
      }
      const { previewJpeg: _omit, ...rest } = ch;
      out[id] = rest;
    }
    return out;
  }

  private push(): void {
    this.emit(this.getSnapshot());
  }

  updateSettings(partial: Partial<AppSettings>): BridgeSnapshot {
    const wasRunning = this.settings.running;
    const prevMode = this.settings.mode;
    if (partial.connections) {
      partial = {
        ...partial,
        connections: migrateConnections(partial.connections),
      };
    }
    // 기본 Relay에서는 화면이 토큰을 직접 넣지 못함. 로그인이 채움.
    if ((partial.mode || this.settings.mode) !== 'relay-custom') {
      const { token: _omitToken, tenantId: _omitTenant, ...safe } = partial;
      partial = safe;
    }
    this.settings = { ...this.settings, ...partial, running: this.settings.running };

    // Direct 요청은 거부 — 외부 Relay만 허용(LAN 경고는 렌더러에서 표시)
    if (partial.mode === 'direct') {
      this.settings.mode = prevMode === 'direct' ? 'relay-default' : prevMode;
      this.authBanner =
        '내부망(같은 Wi‑Fi/LAN)은 지원·권장하지 않습니다. 같은 망이면 NDI를 쓰세요. Bridge/Cam은 외부 LTE·5G·외부 네트워크 전용입니다.';
    } else if (
      partial.mode === 'relay-default' ||
      partial.mode === 'relay-custom'
    ) {
      if (this.authBanner?.includes('내부망')) this.authBanner = null;
    }
    // 로그인되면 인증 배너만 먼저 지움(재시작은 전체 시작)
    if (
      this.settings.mode !== 'direct' &&
      this.settings.tenantId.trim() &&
      this.settings.token.trim() &&
      (this.authBanner?.includes('구독 토큰') || this.authBanner?.includes('로그인'))
    ) {
      this.authBanner = null;
    }

    this.syncChannelShells();
    this.persistSettings();
    this.push();
    if (wasRunning && (partial.mode || partial.connections || partial.outputLock || partial.latencyMs)) {
      void this.restartRunners();
    }
    if (
      wasRunning &&
      (partial.intercomEnabled !== undefined ||
        partial.intercomNickname !== undefined ||
        partial.intercomPhone !== undefined ||
        partial.intercomPassword !== undefined ||
        partial.intercomAffiliation !== undefined ||
        partial.intercomInviteSecret !== undefined)
    ) {
      this.intercomPickedRoomId = '';
      this.intercomRoomChoices = [];
      void this.syncIntercom();
    }
    return this.getSnapshot();
  }

  /** 같은 비밀번호 방이 여러 개일 때 고른 방으로 다시 입장 */
  async selectIntercomRoom(roomId: string): Promise<BridgeSnapshot> {
    this.intercomPickedRoomId = String(roomId || '')
      .trim()
      .toUpperCase();
    this.intercomRoomChoices = [];
    await this.syncIntercom();
    return this.getSnapshot();
  }

  /** 기본 Relay: 아이디·비밀번호로 서버에서 토큰을 받아 기기에만 저장 */
  async login(id: string, password: string): Promise<BridgeSnapshot> {
    const loginId = String(id || '').trim();
    this.settings.loginId = loginId;

    if (this.settings.mode === 'relay-custom') {
      const pass = String(password || '');
      if (!loginId || !pass.trim()) {
        this.authBanner = '아이디와 비밀번호를 입력하세요';
        this.persistSettings();
        this.push();
        return this.getSnapshot();
      }
      this.settings.tenantId = loginId;
      this.settings.token = pass;
      this.authBanner = null;
      this.persistSettings();
      this.push();
      return this.getSnapshot();
    }

    const result = await loginRelayAccount(loginId, String(password || ''));
    if (!result.ok) {
      this.authBanner = result.error;
      this.persistSettings();
      this.push();
      return this.getSnapshot();
    }
    this.settings.tenantId = result.tenantId;
    this.settings.token = result.token;
    this.authBanner = null;
    this.persistSettings();
    this.push();
    return this.getSnapshot();
  }

  /** 이 기기에서만 로그아웃. 서버 계정은 그대로 */
  logout(): BridgeSnapshot {
    this.settings.token = '';
    this.settings.tenantId = '';
    this.authBanner = null;
    if (this.settings.running) {
      void this.stop();
    }
    this.persistSettings();
    this.push();
    return this.getSnapshot();
  }

  async refreshNetwork(): Promise<BridgeSnapshot> {
    this.network = await detectNetwork(DEFAULT_RELAY.host);
    preferNdiAdvertiseIp(this.network.lanIp);
    this.push();
    return this.getSnapshot();
  }

    addConnection(deviceType: DeviceTypeId, overrides?: Partial<BridgeConnection>): BridgeSnapshot {
    const conn = connectionFromPreset(deviceType, overrides);
    if (overrides?.label) conn.label = overrides.label;
    if (overrides?.protocol) conn.protocol = overrides.protocol;
    if (overrides?.path) conn.path = overrides.path;
    if (overrides?.ndiName) conn.ndiName = overrides.ndiName;
    this.settings.connections = [...this.settings.connections, conn];
    this.settings.selectedConnectionId = conn.id;
    this.settings.lastDeviceTypeId = deviceType;
    this.settings.lastCompanyId = companyIdForDevice(deviceType);
    this.channels[conn.id] = emptyChannel(conn);
    this.persistSettings();
    if (this.settings.running) this.startRunner(conn);
    this.push();
    return this.getSnapshot();
  }

  updateConnection(id: string, patch: Partial<BridgeConnection>): BridgeSnapshot {
    const idx = this.settings.connections.findIndex((c) => c.id === id);
    if (idx < 0) return this.getSnapshot();
    const next = { ...this.settings.connections[idx]!, ...patch, id };
    this.settings.connections = this.settings.connections.map((c) => (c.id === id ? next : c));
    this.channels[id] = {
      ...emptyChannel(next),
      led: this.channels[id]?.led || 'idle',
      stats: this.channels[id]?.stats || emptyChannel(next).stats,
    };
    this.persistSettings();
    if (this.settings.running) {
      if (next.enabled) this.startRunner(next);
      else {
        this.runners[id]?.stop();
        delete this.runners[id];
        this.channels[id] = emptyChannel(next);
      }
    }
    this.push();
    return this.getSnapshot();
  }

  removeConnection(id: string): BridgeSnapshot {
    if (this.settings.connections.length <= 1) {
      this.authBanner = '연결은 최소 1개 필요합니다';
      this.push();
      return this.getSnapshot();
    }
    this.runners[id]?.stop();
    delete this.runners[id];
    delete this.channels[id];
    this.settings.connections = this.settings.connections.filter((c) => c.id !== id);
    if (this.settings.selectedConnectionId === id) {
      this.settings.selectedConnectionId = this.settings.connections[0]?.id;
    }
    this.authBanner = null;
    this.persistSettings();
    this.push();
    return this.getSnapshot();
  }

  selectConnection(id: string): BridgeSnapshot {
    if (!this.settings.connections.some((c) => c.id === id)) return this.getSnapshot();
    this.settings.selectedConnectionId = id;
    this.persistSettings();
    this.push();
    return this.getSnapshot();
  }

  private syncChannelShells(): void {
    const ids = new Set(this.settings.connections.map((c) => c.id));
    for (const id of Object.keys(this.channels)) {
      if (!ids.has(id)) {
        this.runners[id]?.stop();
        delete this.runners[id];
        delete this.channels[id];
      }
    }
    for (const c of this.settings.connections) {
      if (!this.channels[c.id]) this.channels[c.id] = emptyChannel(c);
      else {
        this.channels[c.id] = {
          ...this.channels[c.id]!,
          label: c.label,
          deviceType: c.deviceType,
          protocol: c.protocol,
          path: c.path,
          ndiName: c.ndiName,
        };
      }
    }
  }

  private persistSettings(): void {
    const { running: _r, ndiLiveu: _a, ndiVidiu: _b, ...toSave } = this.settings as AppSettings & {
      ndiLiveu?: string;
      ndiVidiu?: string;
    };
    for (const [k, v] of Object.entries(toSave)) {
      this.store.set(k, v);
    }
  }

  private udpPortFor(id: string): number {
    let p = this.udpPorts.get(id);
    if (!p) {
      p = this.nextUdp++;
      this.udpPorts.set(id, p);
    }
    return p;
  }

  async start(): Promise<BridgeSnapshot> {
    this.authBanner = null;
    if (this.settings.mode === 'direct') {
      const r = await this.localRelay.start();
      if (!r.ok) {
        this.authBanner = r.error || '로컬 릴레이 시작 실패';
        this.push();
        return this.getSnapshot();
      }
    } else {
      this.localRelay.stop();
      if (!this.settings.tenantId.trim() || !this.settings.token.trim()) {
        this.authBanner = '서버 설정에서 아이디·비밀번호로 로그인하세요';
        for (const c of this.settings.connections) {
          this.channels[c.id] = { ...emptyChannel(c), led: 'auth_failed' };
        }
        this.push();
        return this.getSnapshot();
      }
    }

    this.network = await detectNetwork(DEFAULT_RELAY.host);
    preferNdiAdvertiseIp(this.network.lanIp);
    this.settings.running = true;
    this.persistSettings();
    await this.restartRunners();
    await this.syncIntercom();
    this.push();
    return this.getSnapshot();
  }

  private async syncIntercom(): Promise<void> {
    this.intercom.stop();
    this.intercomMessage = null;
    this.intercomRoomChoices = [];
    if (!this.settings.running || !this.settings.intercomEnabled) {
      this.intercomStatus = this.settings.intercomEnabled ? '' : '';
      this.push();
      return;
    }
    try {
      await this.intercom.start({
        nickname: this.settings.intercomNickname,
        phone: this.settings.intercomPhone,
        password: this.settings.intercomPassword,
        affiliation: this.settings.intercomAffiliation,
        inviteSecret: this.settings.intercomInviteSecret,
        roomId: this.intercomPickedRoomId,
      });
    } catch (e) {
      this.intercomStatus = e instanceof Error ? e.message : '인터컴 연결 실패';
      this.push();
    }
  }

  private async restartRunners(): Promise<void> {
    for (const id of Object.keys(this.runners)) {
      this.runners[id]?.stop();
      delete this.runners[id];
    }
    for (const c of this.settings.connections) {
      if (c.enabled) this.startRunner(c);
      else this.channels[c.id] = emptyChannel(c);
    }
  }

  /**
   * @param opts.emit false 이면 UI 푸시 생략 (앱 종료 시 파괴된 webContents 보호)
   */
  stop(opts?: { emit?: boolean }): BridgeSnapshot {
    this.settings.running = false;
    for (const id of Object.keys(this.runners)) {
      this.runners[id]?.stop();
      delete this.runners[id];
    }
    for (const c of this.settings.connections) {
      this.channels[c.id] = emptyChannel(c);
    }
    this.localRelay.stop();
    this.intercom.stop();
    this.intercomStatus = '';
    this.intercomMessage = null;
    this.intercomRoomChoices = [];
    this.intercomPickedRoomId = '';
    this.authBanner = null;
    if (opts?.emit !== false) this.push();
    return this.getSnapshot();
  }

  private startRunner(conn: BridgeConnection): void {
    this.runners[conn.id]?.stop();
    const id = conn.id;
    const runner = new ChannelRunner(
      id,
      conn.ndiName,
      () => {
        // path_remap 후에도 최신 connections 기준으로 읽기
        const live = this.settings.connections.find((c) => c.id === id) || conn;
        const u = buildConnectionUrls(this.settings, this.network, live);
        // Direct·Relay 모두 localReadUrl 우선 (Relay=Tailscale RTMP). SRT는 폴백.
        return u.localReadUrl || u.readSrtUrl || '';
      },
      () => this.settings.latencyMs,
      () => this.settings.outputLock,
      (ev) => {
        if (ev.type === 'led') {
          const next = { ...this.channels[id]!, led: ev.led };
          if (ev.led === 'idle') next.previewJpeg = undefined;
          this.channels[id] = next;
        } else if (ev.type === 'stats') {
          this.channels[id] = { ...this.channels[id]!, stats: ev.stats };
        } else if (ev.type === 'preview') {
          // JPEG는 전용 채널로만 UI 갱신 — 전체 스냅샷 push면 렌더러가 클릭 때만 따라옴
          this.channels[id] = { ...this.channels[id]!, previewJpeg: ev.jpeg };
          this.emitPreview(id, ev.jpeg);
          return;
        } else if (ev.type === 'clear_error') {
          const cur = this.channels[id]!;
          if (cur.lastError) {
            this.channels[id] = { ...cur, lastError: undefined };
          }
        } else if (ev.type === 'path_remap') {
          const cur = this.settings.connections.find((c) => c.id === id);
          if (cur && cur.path !== ev.to) {
            this.settings.connections = this.settings.connections.map((c) =>
              c.id === id ? { ...c, path: ev.to } : c,
            );
            this.channels[id] = {
              ...this.channels[id]!,
              path: ev.to,
              lastError: `path ${ev.from} → ${ev.to}`,
            };
            this.persistSettings();
          }
        } else if (ev.type === 'auth_failed') {
          this.authBanner = '인증 실패 (아이디·비밀번호로 다시 로그인하세요)';
          this.channels[id] = {
            ...this.channels[id]!,
            led: 'auth_failed',
            lastError: ev.message,
          };
          for (const r of Object.values(this.runners)) r.stop();
        } else if (ev.type === 'log') {
          const line = ev.line || '';
          if (
            /ffmpeg 없음|NDI DLL 없음|NDI 송신기 실패|dyld|읽기 실패|spawn 오류|ffmpeg:|ffmpeg 종료.*읽기 실패/i.test(
              line,
            )
          ) {
            this.channels[id] = {
              ...this.channels[id]!,
              lastError: line.replace(/^\[.*?\]\s*/, '').slice(0, 160),
            };
          }
        }
        this.push();
      },
      this.udpPortFor(id),
    );
    this.runners[id] = runner;
    this.channels[id] = emptyChannel(conn);
    runner.start();
  }
}
