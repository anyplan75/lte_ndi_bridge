import './styles.css';
import type {
  AppSettings,
  BridgeMode,
  BridgeSnapshot,
  ChannelId,
  LatencyMs,
} from '../shared/types';

declare global {
  interface Window {
    lteBridge: {
      getState: () => Promise<BridgeSnapshot>;
      updateSettings: (p: Partial<AppSettings>) => Promise<BridgeSnapshot>;
      start: () => Promise<BridgeSnapshot>;
      stop: () => Promise<BridgeSnapshot>;
      onUpdate: (cb: (s: BridgeSnapshot) => void) => () => void;
      copyText: (text: string) => Promise<void>;
    };
  }
}

const root = document.getElementById('app')!;
let snap: BridgeSnapshot | null = null;
let copyFlash = '';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function ledClass(led: string): string {
  return `led led-${led}`;
}

function modeOf(s: AppSettings): 'direct' | 'relay' {
  return s.mode === 'direct' ? 'direct' : 'relay';
}

function render(): void {
  if (!snap) {
    root.innerHTML = `<p class="text-mute">불러오는 중…</p>`;
    return;
  }
  const { settings: st, channels, network, urls, authBanner, localRelayRunning } = snap;
  const topMode = modeOf(st);

  root.innerHTML = `
  <header class="flex items-end justify-between gap-4 mb-6">
    <div>
      <p class="text-accent text-xs tracking-[0.2em] uppercase mb-1">Broadcast Relay</p>
      <h1 class="text-3xl font-semibold tracking-tight">LTE-NDI Bridge</h1>
      <p class="text-mute text-sm mt-1">LiveU · VidiU → NDI · Direct / Relay</p>
    </div>
    <button id="btn-run" class="px-6 py-3 rounded-md text-sm font-semibold border transition
      ${st.running ? 'bg-danger/20 border-danger text-danger' : 'bg-accent/15 border-accent text-accent'}">
      ${st.running ? '정지' : '시작'}
    </button>
  </header>

  ${
    authBanner
      ? `<div class="mb-4 px-4 py-3 rounded-md border border-danger/50 bg-danger/10 text-danger text-sm font-medium">${esc(authBanner)}</div>`
      : ''
  }

  <section class="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
    <div class="lg:col-span-2 rounded-lg border border-white/10 bg-panel/80 p-4">
      <div class="flex flex-wrap items-center gap-2 mb-4 seg">
        <span class="text-mute text-xs mr-2">모드</span>
        <button data-top="direct" class="px-3 py-1.5 text-sm rounded border border-white/10 ${topMode === 'direct' ? 'active' : 'text-mute'}">Direct</button>
        <button data-top="relay" class="px-3 py-1.5 text-sm rounded border border-white/10 ${topMode === 'relay' ? 'active' : 'text-mute'}">Relay</button>
      </div>
      ${
        topMode === 'relay'
          ? `<div class="flex flex-wrap gap-2 mb-4 seg">
              <button data-relay="relay-default" class="px-3 py-1.5 text-sm rounded border border-white/10 ${st.mode === 'relay-default' ? 'active' : 'text-mute'}">기본 구독 (Oracle)</button>
              <button data-relay="relay-custom" class="px-3 py-1.5 text-sm rounded border border-white/10 ${st.mode === 'relay-custom' ? 'active' : 'text-mute'}">전용 서버</button>
            </div>`
          : `<p class="text-sm text-mute mb-3">로컬 MediaMTX ${localRelayRunning ? '실행 중' : '대기'} · LAN ${esc(network.lanIp || '—')} · Tailscale ${esc(network.tailscaleIp || '—')}</p>`
      }

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${
          topMode === 'relay'
            ? `
          <label class="block text-xs text-mute">테넌트 ID (userKey)
            <input id="tenant" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm text-ink" value="${esc(st.tenantId)}" placeholder="demo_user" />
          </label>
          <label class="block text-xs text-mute">토큰 (password)
            <input id="token" type="password" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm text-ink" value="${esc(st.token)}" placeholder="구독 토큰" />
          </label>
          ${
            st.mode === 'relay-custom'
              ? `
            <label class="block text-xs text-mute">서버 호스트
              <input id="customHost" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm text-ink" value="${esc(st.customHost)}" />
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="block text-xs text-mute">SRT 포트
                <input id="customSrt" type="number" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm" value="${st.customSrtPort}" />
              </label>
              <label class="block text-xs text-mute">RTMP 포트
                <input id="customRtmp" type="number" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm" value="${st.customRtmpPort}" />
              </label>
            </div>`
              : `<p class="md:col-span-2 text-xs text-mute">기본 서버: ${esc(urls.advertiseHost)} (공개 IP · LTE 현장 송출용)</p>`
          }`
            : `
          <label class="block text-xs text-mute">Direct 복사 주소
            <select id="directAdvertise" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm">
              <option value="auto" ${st.directAdvertise === 'auto' ? 'selected' : ''}>자동 (LAN 우선)</option>
              <option value="lan" ${st.directAdvertise === 'lan' ? 'selected' : ''}>LAN IP</option>
              <option value="tailscale" ${st.directAdvertise === 'tailscale' ? 'selected' : ''}>Tailscale IP</option>
            </select>
          </label>`
        }
        <label class="block text-xs text-mute">지연 프리셋
          <div class="mt-1 flex gap-2 seg" id="latency">
            ${([250, 500, 1000] as LatencyMs[])
              .map(
                (ms) =>
                  `<button data-lat="${ms}" class="flex-1 px-2 py-2 text-sm rounded border border-white/10 ${st.latencyMs === ms ? 'active' : 'text-mute'}">${ms} ms</button>`,
              )
              .join('')}
          </div>
        </label>
        <label class="block text-xs text-mute">NDI LiveU 이름
          <input id="ndiLiveu" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm" value="${esc(st.ndiLiveu)}" />
        </label>
        <label class="block text-xs text-mute">NDI VidiU 이름
          <input id="ndiVidiu" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm" value="${esc(st.ndiVidiu)}" />
        </label>
      </div>
    </div>

    <div class="rounded-lg border border-white/10 bg-panel/80 p-4 space-y-3">
      <h2 class="text-sm font-medium text-mute">송출 URL 복사</h2>
      <button data-copy="liveu" class="w-full text-left px-3 py-2 rounded border border-white/10 hover:border-accent/40 text-xs font-mono break-all">
        LiveU SRT<br/><span class="text-mute">${esc(urls.liveuSrt)}</span>
      </button>
      <button data-copy="vidiu" class="w-full text-left px-3 py-2 rounded border border-white/10 hover:border-accent/40 text-xs font-mono break-all">
        VidiU RTMP<br/><span class="text-mute">${esc(urls.vidiuRtmp)}</span>
      </button>
      ${copyFlash ? `<p class="text-accent text-xs">${esc(copyFlash)}</p>` : ''}
    </div>
  </section>

  <section class="grid grid-cols-1 md:grid-cols-2 gap-4">
    ${channelCard('liveu', 'LiveU', channels.liveu)}
    ${channelCard('vidiu', 'VidiU', channels.vidiu)}
  </section>
  `;

  bind();
}

function channelCard(id: ChannelId, title: string, ch: BridgeSnapshot['channels'][ChannelId]): string {
  const ledLabel =
    ch.led === 'streaming'
      ? '송출 중'
      : ch.led === 'reconnecting'
        ? '재연결'
        : ch.led === 'auth_failed'
          ? '인증 실패'
          : '대기';
  return `
  <div class="rounded-lg border border-white/10 bg-panel/80 p-4">
    <div class="flex items-center justify-between mb-3">
      <h3 class="font-semibold">${title}</h3>
      <div class="flex items-center gap-2 text-xs text-mute">
        <span class="${ledClass(ch.led)}"></span>${ledLabel}
      </div>
    </div>
    <dl class="grid grid-cols-3 gap-2 text-sm">
      <div><dt class="text-mute text-xs">해상도</dt><dd class="font-mono">${esc(ch.stats.resolution)}</dd></div>
      <div><dt class="text-mute text-xs">FPS</dt><dd class="font-mono">${ch.stats.fps || '—'}</dd></div>
      <div><dt class="text-mute text-xs">비트레이트</dt><dd class="font-mono">${ch.stats.bitrateKbps ? ch.stats.bitrateKbps + ' kbps' : '—'}</dd></div>
    </dl>
  </div>`;
}

function bind(): void {
  if (!snap) return;
  document.getElementById('btn-run')?.addEventListener('click', async () => {
    snap = snap!.settings.running ? await window.lteBridge.stop() : await window.lteBridge.start();
    render();
  });

  document.querySelectorAll('[data-top]').forEach((el) => {
    el.addEventListener('click', async () => {
      const top = (el as HTMLElement).dataset.top as 'direct' | 'relay';
      const mode: BridgeMode = top === 'direct' ? 'direct' : 'relay-default';
      snap = await window.lteBridge.updateSettings({ mode });
      render();
    });
  });

  document.querySelectorAll('[data-relay]').forEach((el) => {
    el.addEventListener('click', async () => {
      const mode = (el as HTMLElement).dataset.relay as BridgeMode;
      snap = await window.lteBridge.updateSettings({ mode });
      render();
    });
  });

  document.querySelectorAll('[data-lat]').forEach((el) => {
    el.addEventListener('click', async () => {
      const latencyMs = Number((el as HTMLElement).dataset.lat) as LatencyMs;
      snap = await window.lteBridge.updateSettings({ latencyMs });
      render();
    });
  });

  const saveField = async (partial: Partial<AppSettings>) => {
    snap = await window.lteBridge.updateSettings(partial);
    render();
  };

  const tenant = document.getElementById('tenant') as HTMLInputElement | null;
  tenant?.addEventListener('change', () => void saveField({ tenantId: tenant.value }));
  const token = document.getElementById('token') as HTMLInputElement | null;
  token?.addEventListener('change', () => void saveField({ token: token.value }));
  const customHost = document.getElementById('customHost') as HTMLInputElement | null;
  customHost?.addEventListener('change', () => void saveField({ customHost: customHost.value }));
  const customSrt = document.getElementById('customSrt') as HTMLInputElement | null;
  customSrt?.addEventListener('change', () => void saveField({ customSrtPort: Number(customSrt.value) || 8890 }));
  const customRtmp = document.getElementById('customRtmp') as HTMLInputElement | null;
  customRtmp?.addEventListener('change', () => void saveField({ customRtmpPort: Number(customRtmp.value) || 1935 }));
  const ndiLiveu = document.getElementById('ndiLiveu') as HTMLInputElement | null;
  ndiLiveu?.addEventListener('change', () => void saveField({ ndiLiveu: ndiLiveu.value || 'LIVEU-IN' }));
  const ndiVidiu = document.getElementById('ndiVidiu') as HTMLInputElement | null;
  ndiVidiu?.addEventListener('change', () => void saveField({ ndiVidiu: ndiVidiu.value || 'VIDIU-IN' }));
  const directAdvertise = document.getElementById('directAdvertise') as HTMLSelectElement | null;
  directAdvertise?.addEventListener('change', () =>
    void saveField({ directAdvertise: directAdvertise.value as AppSettings['directAdvertise'] }),
  );

  document.querySelectorAll('[data-copy]').forEach((el) => {
    el.addEventListener('click', async () => {
      const which = (el as HTMLElement).dataset.copy;
      const text = which === 'liveu' ? snap!.urls.liveuSrt : snap!.urls.vidiuRtmp;
      await window.lteBridge.copyText(text);
      copyFlash = '클립보드에 복사됨';
      render();
      setTimeout(() => {
        copyFlash = '';
        render();
      }, 1500);
    });
  });
}

async function boot(): Promise<void> {
  snap = await window.lteBridge.getState();
  render();
  window.lteBridge.onUpdate((s) => {
    snap = s;
    render();
  });
}

void boot();
