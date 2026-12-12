import {
  AppSettings,
  BridgeSnapshot,
  ChannelId,
  ChannelState,
  DEFAULT_SETTINGS,
  DEFAULT_RELAY,
} from '../shared/types';
import { buildUrls } from '../shared/urls';
import { ChannelRunner } from './channelRunner';
import { LocalRelay } from './localRelay';
import { detectNetwork } from './network';

// electron-store CJS
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ElectronStore = require('electron-store') as new (opts?: object) => {
  store: AppSettings;
  set: (key: string, value: unknown) => void;
};

type Emit = (snap: BridgeSnapshot) => void;

function emptyChannel(id: ChannelId): ChannelState {
  return {
    id,
    led: 'idle',
    stats: { resolution: '—', fps: 0, bitrateKbps: 0 },
  };
}

export class BridgeController {
  private store: InstanceType<typeof ElectronStore>;
  private settings: AppSettings;
  private channels: Record<ChannelId, ChannelState> = {
    liveu: emptyChannel('liveu'),
    vidiu: emptyChannel('vidiu'),
  };
  private runners: Partial<Record<ChannelId, ChannelRunner>> = {};
  private localRelay = new LocalRelay();
  private network: import('../shared/types').NetworkHints = {
    lanIp: null,
    tailscaleIp: null,
    publicIp: DEFAULT_RELAY.host,
  };
  private authBanner: string | null = null;
  private emit: Emit;

  constructor(emit: Emit) {
    this.emit = emit;
    this.store = new ElectronStore({
      name: 'lte-ndi-bridge-settings',
      defaults: DEFAULT_SETTINGS,
    });
    this.settings = { ...DEFAULT_SETTINGS, ...this.store.store };
    this.settings.running = false;
  }

  async init(): Promise<void> {
    this.network = await detectNetwork(DEFAULT_RELAY.host);
    this.push();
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
    this.settings = { ...this.settings, ...partial, running: this.settings.running };
    // 민감·연결 관련 저장
    this.persistSettings();
    this.push();
    if (wasRunning && partial.mode) {
      // 모드 변경 시 재시작
      void this.stop();
    }
    return this.getSnapshot();
  }

  private persistSettings(): void {
    const { running: _r, ...toSave } = this.settings;
    for (const [k, v] of Object.entries(toSave)) {
      this.store.set(k, v);
    }
  }

  async start(): Promise<BridgeSnapshot> {
    this.authBanner = null;
    if (this.settings.mode === 'direct') {
      const r = this.localRelay.start();
      if (!r.ok) {
        this.authBanner = r.error || '로컬 릴레이 시작 실패';
        this.push();
        return this.getSnapshot();
      }
    } else {
      this.localRelay.stop();
      if (!this.settings.tenantId.trim() || !this.settings.token.trim()) {
        this.authBanner = '인증 실패 (구독 토큰 확인 필요)';
        this.channels.liveu.led = 'auth_failed';
        this.channels.vidiu.led = 'auth_failed';
        this.push();
        return this.getSnapshot();
      }
    }

    this.network = await detectNetwork(DEFAULT_RELAY.host);
    this.settings.running = true;
    this.persistSettings();

    this.startRunner('liveu', 5611);
    this.startRunner('vidiu', 5612);
    this.push();
    return this.getSnapshot();
  }

  stop(): BridgeSnapshot {
    this.settings.running = false;
    for (const id of Object.keys(this.runners) as ChannelId[]) {
      this.runners[id]?.stop();
      delete this.runners[id];
      this.channels[id] = emptyChannel(id);
    }
    this.localRelay.stop();
    this.authBanner = null;
    this.push();
    return this.getSnapshot();
  }

  private startRunner(id: ChannelId, udpPort: number): void {
    this.runners[id]?.stop();
    const ndiName = id === 'liveu' ? this.settings.ndiLiveu : this.settings.ndiVidiu;
    const runner = new ChannelRunner(
      id,
      ndiName,
      () => {
        // Direct: 로컬 RTMP 읽기(SRT 없는 Windows ffmpeg도 가능). Relay: SRT read.
        if (this.settings.mode === 'direct') {
          return id === 'liveu' ? 'rtmp://127.0.0.1:1935/liveu' : 'rtmp://127.0.0.1:1935/vidiu';
        }
        const urls = buildUrls(this.settings, this.network);
        return id === 'liveu' ? urls.readLiveuSrt : urls.readVidiuSrt;
      },
      () => this.settings.latencyMs,
      (ev) => {
        if (ev.type === 'led') {
          this.channels[id] = { ...this.channels[id], led: ev.led };
        } else if (ev.type === 'stats') {
          this.channels[id] = { ...this.channels[id], stats: ev.stats };
        } else if (ev.type === 'auth_failed') {
          this.authBanner = '인증 실패 (구독 토큰 확인 필요)';
          this.channels[id] = {
            ...this.channels[id],
            led: 'auth_failed',
            lastError: ev.message,
          };
          // 인증 실패 시 양쪽 재연결 중단
          for (const r of Object.values(this.runners)) r?.stop();
        }
        this.push();
      },
      udpPort,
    );
    this.runners[id] = runner;
    runner.start();
  }
}
