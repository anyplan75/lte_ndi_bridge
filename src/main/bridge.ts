/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 */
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
} from '../shared/types';
import { buildConnectionUrls, buildUrls, resolveRelayHost } from '../shared/urls';
import { mintRelayTicket } from '../shared/relayTicket';
import { PROTECTION_API_DEFAULT_PORT } from '../shared/apiTypes';
import { ChannelRunner } from './channelRunner';
import { LocalRelay } from './localRelay';
import { detectNetwork } from './network';
import { getStoreEncryptionKey } from './secureStore';
import { ProtectionApiServer } from './protectionApiServer';
import {
  fetchRemoteRelayEndpoints,
  resolveRelayEndpointInfo,
  saveCachedRelay,
} from './relayEndpoints';
import { syncCatalogFromApi } from './catalogSync';
import { projectRoot } from './paths';

// electron-store CJS
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ElectronStore = require('electron-store') as new (opts?: object) => {
  store: Record<string, unknown>;
  set: (key: string, value: unknown) => void;
  get: (key: string) => unknown;
};

type Emit = (snap: BridgeSnapshot) => void;

function emptyChannel(conn: BridgeConnection): ChannelState {
  return {
    id: conn.id,
    led: 'idle',
    stats: { resolution: '—', fps: 0, bitrateKbps: 0 },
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
  /** 연결별 UDP 중계 포트 (SRT→UDP 폴백용) */
  private udpPorts = new Map<string, number>();
  private nextUdp = 5611;
  private apiServer: ProtectionApiServer;
  private apiPort = PROTECTION_API_DEFAULT_PORT;

  constructor(emit: Emit) {
    this.emit = emit;
    this.apiServer = new ProtectionApiServer(() =>
      resolveRelayEndpointInfo({
        appRoot: projectRoot(),
        apiBaseUrl: this.settings?.apiBaseUrl,
        customHost: this.settings?.customHost,
        customSrtPort: this.settings?.customSrtPort,
        customRtmpPort: this.settings?.customRtmpPort,
        mode: this.settings?.mode || 'direct',
      }),
    );
    this.store = new ElectronStore({
      name: 'lte-ndi-bridge-settings',
      defaults: DEFAULT_SETTINGS,
      encryptionKey: getStoreEncryptionKey(),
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
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      connections,
      selectedConnectionId,
      running: false,
    };
    delete (this.settings as { ndiLiveu?: string }).ndiLiveu;
    delete (this.settings as { ndiVidiu?: string }).ndiVidiu;
    for (const c of this.settings.connections) {
      this.channels[c.id] = emptyChannel(c);
    }
  }

  async init(): Promise<void> {
    await this.refreshRelayEndpointCache();
    const remoteBase = (this.settings.apiBaseUrl || process.env.LTE_NDI_API_BASE || '').trim();
    if (remoteBase) {
      void syncCatalogFromApi(remoteBase);
    }
    const probeHost = this.settings.cachedRelayHost || DEFAULT_RELAY.host || '1.1.1.1';
    this.network = await detectNetwork(probeHost);
    try {
      this.apiPort = await this.apiServer.start(PROTECTION_API_DEFAULT_PORT);
    } catch {
      /* 포트 충돌 시 무시 — 티켓 발급은 실패 안내 */
    }
    this.persistSettings();
    this.push();
  }

  /** 원격 API → secrets → 캐시 순으로 기본 릴레이 호스트 채움 */
  async refreshRelayEndpointCache(): Promise<void> {
    const remoteBase = (this.settings.apiBaseUrl || process.env.LTE_NDI_API_BASE || '').trim();
    if (remoteBase) {
      const remote = await fetchRemoteRelayEndpoints(remoteBase);
      if (remote?.host) {
        this.settings.cachedRelayHost = remote.host;
        this.settings.cachedRelaySrtPort = remote.srtPort;
        this.settings.cachedRelayRtmpPort = remote.rtmpPort;
        return;
      }
    }
    const info = resolveRelayEndpointInfo({
      appRoot: projectRoot(),
      apiBaseUrl: remoteBase,
      customHost: this.settings.customHost,
      customSrtPort: this.settings.customSrtPort,
      customRtmpPort: this.settings.customRtmpPort,
      mode: this.settings.mode,
    });
    if (info.host) {
      this.settings.cachedRelayHost = info.host;
      this.settings.cachedRelaySrtPort = info.srtPort;
      this.settings.cachedRelayRtmpPort = info.rtmpPort;
      if (info.source === 'secrets' || info.source === 'api') {
        saveCachedRelay({
          host: info.host,
          srtPort: info.srtPort,
          rtmpPort: info.rtmpPort,
          label: info.label,
        });
      }
    }
  }

  /**
   * Relay QR용 단기 티켓. 장기 구독 토큰은 QR에 넣지 않습니다.
   * redeemBase는 폰이 닿는 LAN(또는 설정한 apiBaseUrl)입니다.
   */
  mintQrTicket(connectionId: string): {
    ticketId: string;
    redeemBaseUrl: string;
    expiresAtMs: number;
  } | null {
    const conn = this.settings.connections.find((c) => c.id === connectionId);
    if (!conn) return null;
    if (this.settings.mode === 'direct') return null;
    const tenant = this.settings.tenantId.trim();
    const pass = this.settings.token;
    if (!tenant || !pass) return null;

    const { host, srtPort, rtmpPort } = resolveRelayHost(this.settings);
    if (!host) return null;

    const pathName = `live/${tenant}/${conn.path}`;
    const lan = this.network.lanIp || this.network.tailscaleIp || '127.0.0.1';
    const remoteApi = (this.settings.apiBaseUrl || '').trim().replace(/\/$/, '');
    const redeemBaseUrl = remoteApi || `http://${lan}:${this.apiPort}`;

    const rec = mintRelayTicket({
      redeemBaseUrl,
      host,
      srtPort,
      rtmpPort,
      path: pathName,
      protocol: conn.protocol,
      latencyMs: this.settings.latencyMs,
      tenantId: tenant,
      publishPass: pass,
    });
    return {
      ticketId: rec.ticket.ticketId,
      redeemBaseUrl: rec.ticket.redeemBaseUrl,
      expiresAtMs: rec.ticket.expiresAtMs,
    };
  }

  dispose(): void {
    this.apiServer.stop();
  }

  getSnapshot(): BridgeSnapshot {
    return {
      settings: this.settings,
      channels: this.channels,
      network: this.network,
      urls: buildUrls(this.settings, this.network),
      authBanner: this.authBanner,
      localRelayRunning: this.localRelay.running,
    };
  }

  private push(): void {
    this.emit(this.getSnapshot());
  }

  updateSettings(partial: Partial<AppSettings>): BridgeSnapshot {
    const wasRunning = this.settings.running;
    if (partial.connections) {
      partial = {
        ...partial,
        connections: migrateConnections(partial.connections),
      };
    }
    this.settings = { ...this.settings, ...partial, running: this.settings.running };
    this.syncChannelShells();
    this.persistSettings();
    this.push();
    if (wasRunning && (partial.mode || partial.connections)) {
      void this.restartRunners();
    }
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
        this.authBanner = '인증 실패 (구독 토큰 확인 필요)';
        for (const c of this.settings.connections) {
          this.channels[c.id] = { ...emptyChannel(c), led: 'auth_failed' };
        }
        this.push();
        return this.getSnapshot();
      }
    }

    await this.refreshRelayEndpointCache();
    const probeHost = this.settings.cachedRelayHost || DEFAULT_RELAY.host || '1.1.1.1';
    this.network = await detectNetwork(probeHost);
    this.settings.running = true;
    this.persistSettings();
    await this.restartRunners();
    this.push();
    return this.getSnapshot();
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
        const u = buildConnectionUrls(this.settings, this.network, conn);
        if (this.settings.mode === 'direct') return u.localReadUrl;
        return u.readSrtUrl || u.localReadUrl;
      },
      () => this.settings.latencyMs,
      (ev) => {
        if (ev.type === 'led') {
          this.channels[id] = { ...this.channels[id]!, led: ev.led };
        } else if (ev.type === 'stats') {
          this.channels[id] = { ...this.channels[id]!, stats: ev.stats };
        } else if (ev.type === 'auth_failed') {
          this.authBanner = '인증 실패 (구독 토큰 확인 필요)';
          this.channels[id] = {
            ...this.channels[id]!,
            led: 'auth_failed',
            lastError: ev.message,
          };
          for (const r of Object.values(this.runners)) r.stop();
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
