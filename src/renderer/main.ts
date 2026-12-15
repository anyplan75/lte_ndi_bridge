import './styles.css';
import QRCode from 'qrcode';
import type { CompanyId } from '../shared/deviceCatalog';
import {
  DEVICE_COMPANIES,
  companyIdForDevice,
  formatSetupGuide,
  getProduct,
  productsForCompany,
  type BridgeConnection,
  type DeviceTypeId,
  type StreamProtocol,
} from '../shared/devicePresets';
import type { AppSettings, BridgeMode, BridgeSnapshot, LatencyMs } from '../shared/types';
import { buildConnectQrForConnection, qrToJson, type QrHostChoice } from '../shared/qrSchema';

declare global {
  interface Window {
    lteBridge: {
      getState: () => Promise<BridgeSnapshot>;
      updateSettings: (p: Partial<AppSettings>) => Promise<BridgeSnapshot>;
      start: () => Promise<BridgeSnapshot>;
      stop: () => Promise<BridgeSnapshot>;
      addConnection: (
        deviceType: DeviceTypeId,
        overrides?: Partial<BridgeConnection>,
      ) => Promise<BridgeSnapshot>;
      updateConnection: (id: string, patch: Partial<BridgeConnection>) => Promise<BridgeSnapshot>;
      removeConnection: (id: string) => Promise<BridgeSnapshot>;
      selectConnection: (id: string) => Promise<BridgeSnapshot>;
      mintQrTicket: (
        connectionId: string,
      ) => Promise<{ ticketId: string; redeemBaseUrl: string; expiresAtMs: number } | null>;
      onUpdate: (cb: (s: BridgeSnapshot) => void) => () => void;
      copyText: (text: string) => Promise<void>;
    };
  }
}

const root = document.getElementById('app')!;
let snap: BridgeSnapshot | null = null;
let copyFlash = '';
let qrDataUrl = '';
let qrJson = '';
let qrHostChoice: QrHostChoice = 'lan';
let qrCustomHost = '';
let addCompanyId: CompanyId = 'liveu';
let addDeviceType: DeviceTypeId = 'liveu';
let showSetupGuide = true;
let customDraft = { protocol: 'srt' as StreamProtocol, path: 'custom', ndiName: 'CUSTOM-IN', label: 'Custom' };

function syncPickerFromSettings(): void {
  if (!snap) return;
  addCompanyId = snap.settings.lastCompanyId || companyIdForDevice(snap.settings.lastDeviceTypeId);
  addDeviceType = snap.settings.lastDeviceTypeId || productsForCompany(addCompanyId)[0]!.id;
  if (companyIdForDevice(addDeviceType) !== addCompanyId) {
    addDeviceType = productsForCompany(addCompanyId)[0]!.id;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function ledClass(led: string): string {
  return `led led-${led}`;
}

function modeOf(s: AppSettings): 'direct' | 'relay' {
  return s.mode === 'direct' ? 'direct' : 'relay';
}

function selectedConn(): BridgeConnection | null {
  if (!snap) return null;
  const id = snap.settings.selectedConnectionId;
  const list = snap.settings.connections;
  return list.find((c) => c.id === id) || list[0] || null;
}

async function refreshQr(): Promise<void> {
  if (!snap) return;
  const conn = selectedConn();
  if (!conn) {
    qrJson = '';
    qrDataUrl = '';
    return;
  }
  const product = getProduct(conn.deviceType);
  let relayTicket: { ticketId: string; redeemBaseUrl: string; expiresAtMs: number } | undefined;
  if (snap.settings.mode !== 'direct') {
    const t = await window.lteBridge.mintQrTicket(conn.id);
    if (t) relayTicket = t;
  }
  const payload = buildConnectQrForConnection({
    settings: snap.settings,
    network: snap.network,
    connection: conn,
    hostChoice: qrHostChoice,
    customHost: qrCustomHost,
    recommendedBitrateKbps:
      conn.recommendedBitrateKbps ?? product.bridgeDefaults.recommendedBitrateKbps,
    relayTicket,
  });
  qrJson = qrToJson(payload);
  try {
    qrDataUrl = await QRCode.toDataURL(qrJson, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 280,
      color: { dark: '#0b0d12', light: '#ffffff' },
    });
  } catch {
    qrDataUrl = '';
  }
}

function render(): void {
  if (!snap) {
    root.innerHTML = `<p class="text-mute">불러오는 중…</p>`;
    return;
  }
  const { settings: st, channels, network, urls, authBanner, localRelayRunning } = snap;
  const topMode = modeOf(st);
  const conn = selectedConn();
  const connUrls = conn ? urls.connections.find((u) => u.connectionId === conn.id) : null;
  // 게시 URL 표시는 QR과 동일 호스트(LAN/Tailscale/직접입력) — 카드·Cam 스캔이 어긋나지 않게
  let displayPublishUrl = connUrls?.publishUrl || '';
  try {
    if (qrJson) {
      const j = JSON.parse(qrJson) as { rtmpUrl?: string; srtUrl?: string };
      displayPublishUrl = j.rtmpUrl || j.srtUrl || displayPublishUrl;
    }
  } catch {
    /* ignore */
  }

  root.innerHTML = `
  <header class="flex items-end justify-between gap-4 mb-6">
    <div>
      <p class="text-accent text-xs tracking-[0.2em] uppercase mb-1">Broadcast Relay</p>
      <h1 class="text-3xl font-semibold tracking-tight">LTE-NDI Bridge</h1>
      <p class="text-mute text-sm mt-1">회사 → 제품 선택 · 세팅 안내 · NDI (연결 수 제한 없음)</p>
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
        <button data-top="direct" class="px-3 py-1.5 text-sm rounded border border-white/10 ${topMode === 'direct' ? 'active' : 'text-mute'}">Direct (기본)</button>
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

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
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
              : `<p class="md:col-span-2 text-xs text-mute">기본 서버: ${esc(urls.advertiseHost)} (공개 IP · LTE 현장)</p>`
          }`
            : `
          <label class="block text-xs text-mute">QR 호스트
            <select id="qrHostChoice" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm">
              <option value="lan" ${qrHostChoice === 'lan' ? 'selected' : ''}>LAN ${esc(network.lanIp || '없음')}</option>
              <option value="tailscale" ${qrHostChoice === 'tailscale' ? 'selected' : ''}>Tailscale ${esc(network.tailscaleIp || '없음')}</option>
              <option value="custom" ${qrHostChoice === 'custom' ? 'selected' : ''}>직접 입력 / DDNS</option>
            </select>
          </label>
          <label class="block text-xs text-mute">직접 호스트 (DDNS 등)
            <input id="qrCustomHost" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-3 py-2 text-sm" value="${esc(qrCustomHost)}" placeholder="예: studio.example.com" ${qrHostChoice !== 'custom' ? 'disabled' : ''} />
          </label>`
        }
        <label class="block text-xs text-mute md:col-span-2">지연 프리셋
          <div class="mt-1 flex gap-2 seg" id="latency">
            ${([250, 500, 1000] as LatencyMs[])
              .map(
                (ms) =>
                  `<button data-lat="${ms}" class="flex-1 px-2 py-2 text-sm rounded border border-white/10 ${st.latencyMs === ms ? 'active' : 'text-mute'}">${ms} ms</button>`,
              )
              .join('')}
          </div>
        </label>
      </div>

      <div class="border-t border-white/10 pt-4">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-sm font-medium">연결 (기기)</h2>
          <span class="text-xs text-mute">${st.connections.length}개 · 채널 수 제한 없음</span>
        </div>
        <div class="space-y-2 mb-3">
          ${st.connections.map((c) => connectionRow(c, channels[c.id], c.id === conn?.id)).join('')}
        </div>
        ${addConnectionPanel(conn)}
      </div>
    </div>

    <div class="rounded-lg border border-accent/30 bg-panel/80 p-4 space-y-3">
      <h2 class="text-sm font-medium text-accent">센더 연결 QR</h2>
      <p class="text-xs text-mute">${conn ? esc(conn.label) : '연결을 선택하세요'}</p>
      <div class="flex justify-center bg-white rounded p-2 min-h-[200px] items-center">
        ${qrDataUrl ? `<img src="${qrDataUrl}" alt="연결 QR" class="w-[240px] h-[240px]" />` : `<span class="text-mute text-xs">QR 생성 중…</span>`}
      </div>
      <p class="text-xs text-mute leading-relaxed">선택 연결의 프로토콜·경로·권장 비트레이트가 QR에 포함됩니다. Cam Sender 스캔 시 프로필·품질 기본값으로 저장됩니다. 하드웨어 세팅은 왼쪽「세팅 안내」를 보세요.</p>
      <button id="btn-copy-qr" class="w-full px-3 py-2 rounded border border-white/10 hover:border-accent/40 text-sm">QR JSON 복사</button>
      ${
        displayPublishUrl
          ? `<button id="btn-copy-pub" class="w-full text-left px-3 py-2 rounded border border-white/10 hover:border-accent/40 text-xs font-mono break-all">
        게시 URL<br/><span class="text-mute">${esc(displayPublishUrl)}</span>
      </button>`
          : ''
      }
      ${copyFlash ? `<p class="text-accent text-xs">${esc(copyFlash)}</p>` : ''}
    </div>
  </section>

  <section class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
    ${st.connections.map((c) => channelCard(c, channels[c.id])).join('')}
  </section>
  `;

  bind();
}

function addConnectionPanel(conn: BridgeConnection | null): string {
  const products = productsForCompany(addCompanyId);
  const product = getProduct(addDeviceType);
  const defaults = product.bridgeDefaults;
  const selectedProduct = conn ? getProduct(conn.deviceType) : product;
  /** 안내: 방금 고른 제품 우선(추가 전 읽기). 선택 연결이 있으면 그 제품도 표시 */
  const guideProduct = product;
  const guideText = formatSetupGuide(guideProduct);

  return `
        <div class="rounded border border-white/10 p-3 bg-[#0e1118]/60 space-y-2">
          <p class="text-xs text-mute">연결 추가 — 회사 → 제품 (연결 시 해당 기본 세팅 적용)</p>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
            <label class="block text-xs text-mute">회사
              <select id="addCompany" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-2 text-sm">
                ${DEVICE_COMPANIES.map(
                  (c) =>
                    `<option value="${c.id}" ${addCompanyId === c.id ? 'selected' : ''}>${esc(c.label)}</option>`,
                ).join('')}
              </select>
            </label>
            <label class="block text-xs text-mute">제품
              <select id="addDeviceType" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-2 text-sm">
                ${products
                  .map(
                    (p) =>
                      `<option value="${p.id}" ${addDeviceType === p.id ? 'selected' : ''}>${esc(p.label)}</option>`,
                  )
                  .join('')}
              </select>
            </label>
          </div>
          <p class="text-xs text-mute">${esc(product.blurbKo)}</p>
          <p class="text-xs font-mono text-ink/90">기본: ${esc(defaults.protocol.toUpperCase())} · ${esc(defaults.resolution)}@${defaults.fps} · ${defaults.recommendedBitrateKbps}kbps · path ${esc(defaults.path)} · NDI ${esc(defaults.ndiName)}</p>
          <div class="flex flex-wrap gap-2">
            <button id="btn-add-conn" class="px-3 py-2 text-sm rounded border border-accent/40 text-accent hover:bg-accent/10">이 제품으로 추가</button>
            <button id="btn-toggle-guide" class="px-3 py-2 text-sm rounded border border-white/10 text-mute hover:text-ink">${showSetupGuide ? '세팅 안내 숨기기' : '세팅 안내 보기'}</button>
          </div>
          <div id="customFields" class="${addDeviceType === 'custom' ? '' : 'hidden'} grid grid-cols-2 gap-2">
            <label class="block text-xs text-mute">표시 이름
              <input id="customLabel" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm" value="${esc(customDraft.label)}" />
            </label>
            <label class="block text-xs text-mute">프로토콜
              <select id="customProtocol" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm">
                <option value="srt" ${customDraft.protocol === 'srt' ? 'selected' : ''}>SRT</option>
                <option value="rtmp" ${customDraft.protocol === 'rtmp' ? 'selected' : ''}>RTMP</option>
              </select>
            </label>
            <label class="block text-xs text-mute">경로 (path)
              <input id="customPath" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm font-mono" value="${esc(customDraft.path)}" />
            </label>
            <label class="block text-xs text-mute">NDI 이름
              <input id="customNdi" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm font-mono" value="${esc(customDraft.ndiName)}" />
            </label>
          </div>
          ${
            showSetupGuide
              ? `<div class="mt-2 max-h-64 overflow-y-auto rounded border border-white/10 bg-black/30 p-3 text-xs text-mute whitespace-pre-wrap leading-relaxed">${esc(guideText)}</div>`
              : ''
          }
        </div>
        ${
          conn
            ? `<div class="mt-3 grid grid-cols-2 gap-2">
          <label class="block text-xs text-mute">선택 연결 표시 이름
            <input id="editLabel" data-conn="${esc(conn.id)}" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm" value="${esc(conn.label)}" />
          </label>
          <label class="block text-xs text-mute">NDI 이름
            <input id="editNdi" data-conn="${esc(conn.id)}" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm font-mono" value="${esc(conn.ndiName)}" />
          </label>
          ${
            conn.deviceType === 'custom'
              ? `<label class="block text-xs text-mute">프로토콜
              <select id="editProtocol" data-conn="${esc(conn.id)}" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm">
                <option value="srt" ${conn.protocol === 'srt' ? 'selected' : ''}>SRT</option>
                <option value="rtmp" ${conn.protocol === 'rtmp' ? 'selected' : ''}>RTMP</option>
              </select>
            </label>
            <label class="block text-xs text-mute">경로
              <input id="editPath" data-conn="${esc(conn.id)}" class="mt-1 w-full bg-[#0e1118] border border-white/10 rounded px-2 py-1.5 text-sm font-mono" value="${esc(conn.path)}" />
            </label>`
              : `<p class="col-span-2 text-xs text-mute">${esc(conn.protocol.toUpperCase())} · path <span class="font-mono">${esc(conn.path)}</span> · 기본 ${conn.width || selectedProduct.bridgeDefaults.width}x${conn.height || selectedProduct.bridgeDefaults.height}@${conn.fps || selectedProduct.bridgeDefaults.fps} · ${conn.recommendedBitrateKbps || selectedProduct.bridgeDefaults.recommendedBitrateKbps}kbps</p>`
          }
        </div>`
            : ''
        }`;
}

function connectionRow(
  c: BridgeConnection,
  ch: BridgeSnapshot['channels'][string] | undefined,
  selected: boolean,
): string {
  const led = ch?.led || 'idle';
  return `
  <div class="flex items-center gap-2 px-2 py-2 rounded border ${selected ? 'border-accent/50 bg-accent/5' : 'border-white/10'}">
    <button data-select="${esc(c.id)}" class="flex-1 text-left text-sm">
      <span class="font-medium">${esc(c.label)}</span>
      <span class="text-mute text-xs ml-2">${esc(c.protocol.toUpperCase())} · ${esc(c.path)} · NDI ${esc(c.ndiName)}</span>
    </button>
    <span class="${ledClass(led)}" title="${led}"></span>
    <button data-remove="${esc(c.id)}" class="text-xs text-mute hover:text-danger px-2" title="삭제">삭제</button>
  </div>`;
}

function channelCard(c: BridgeConnection, ch: BridgeSnapshot['channels'][string] | undefined): string {
  const led = ch?.led || 'idle';
  const stats = ch?.stats || { resolution: '—', fps: 0, bitrateKbps: 0 };
  const ledLabel =
    led === 'streaming'
      ? '송출 중'
      : led === 'reconnecting'
        ? '재연결'
        : led === 'auth_failed'
          ? '인증 실패'
          : '대기';
  return `
  <div class="rounded-lg border border-white/10 bg-panel/80 p-4">
    <div class="flex items-center justify-between mb-3">
      <div>
        <h3 class="font-semibold">${esc(c.label)}</h3>
        <p class="text-xs text-mute font-mono">${esc(c.ndiName)} · ${esc(c.protocol)}/${esc(c.path)}</p>
      </div>
      <div class="flex items-center gap-2 text-xs text-mute">
        <span class="${ledClass(led)}"></span>${ledLabel}
      </div>
    </div>
    <dl class="grid grid-cols-3 gap-2 text-sm">
      <div><dt class="text-mute text-xs">해상도</dt><dd class="font-mono">${esc(stats.resolution)}</dd></div>
      <div><dt class="text-mute text-xs">FPS</dt><dd class="font-mono">${stats.fps || '—'}</dd></div>
      <div><dt class="text-mute text-xs">비트레이트</dt><dd class="font-mono">${stats.bitrateKbps ? stats.bitrateKbps + ' kbps' : '—'}</dd></div>
    </dl>
  </div>`;
}

function bind(): void {
  if (!snap) return;
  document.getElementById('btn-run')?.addEventListener('click', async () => {
    snap = snap!.settings.running ? await window.lteBridge.stop() : await window.lteBridge.start();
    await refreshQr();
    render();
  });

  document.querySelectorAll('[data-top]').forEach((el) => {
    el.addEventListener('click', async () => {
      const top = (el as HTMLElement).dataset.top as 'direct' | 'relay';
      const mode: BridgeMode = top === 'direct' ? 'direct' : 'relay-default';
      snap = await window.lteBridge.updateSettings({ mode });
      await refreshQr();
      render();
    });
  });

  document.querySelectorAll('[data-relay]').forEach((el) => {
    el.addEventListener('click', async () => {
      const mode = (el as HTMLElement).dataset.relay as BridgeMode;
      snap = await window.lteBridge.updateSettings({ mode });
      await refreshQr();
      render();
    });
  });

  document.querySelectorAll('[data-lat]').forEach((el) => {
    el.addEventListener('click', async () => {
      const latencyMs = Number((el as HTMLElement).dataset.lat) as LatencyMs;
      snap = await window.lteBridge.updateSettings({ latencyMs });
      await refreshQr();
      render();
    });
  });

  const saveField = async (partial: Partial<AppSettings>) => {
    snap = await window.lteBridge.updateSettings(partial);
    await refreshQr();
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

  const qrHostEl = document.getElementById('qrHostChoice') as HTMLSelectElement | null;
  qrHostEl?.addEventListener('change', async () => {
    qrHostChoice = qrHostEl.value as QrHostChoice;
    await refreshQr();
    render();
  });
  const qrCustomEl = document.getElementById('qrCustomHost') as HTMLInputElement | null;
  qrCustomEl?.addEventListener('change', async () => {
    qrCustomHost = qrCustomEl.value;
    await refreshQr();
    render();
  });

  document.querySelectorAll('[data-select]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.select!;
      snap = await window.lteBridge.selectConnection(id);
      const c = snap.settings.connections.find((x) => x.id === id);
      if (c) {
        addDeviceType = c.deviceType;
        addCompanyId = companyIdForDevice(c.deviceType);
        snap = await window.lteBridge.updateSettings({
          lastCompanyId: addCompanyId,
          lastDeviceTypeId: addDeviceType,
        });
      }
      await refreshQr();
      render();
    });
  });

  document.querySelectorAll('[data-remove]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.remove!;
      snap = await window.lteBridge.removeConnection(id);
      await refreshQr();
      render();
    });
  });

  const addCompanyEl = document.getElementById('addCompany') as HTMLSelectElement | null;
  addCompanyEl?.addEventListener('change', async () => {
    addCompanyId = addCompanyEl.value as CompanyId;
    const first = productsForCompany(addCompanyId)[0]!;
    addDeviceType = first.id;
    snap = await window.lteBridge.updateSettings({
      lastCompanyId: addCompanyId,
      lastDeviceTypeId: addDeviceType,
    });
    render();
  });

  const addTypeEl = document.getElementById('addDeviceType') as HTMLSelectElement | null;
  addTypeEl?.addEventListener('change', async () => {
    addDeviceType = addTypeEl.value as DeviceTypeId;
    addCompanyId = companyIdForDevice(addDeviceType);
    snap = await window.lteBridge.updateSettings({
      lastCompanyId: addCompanyId,
      lastDeviceTypeId: addDeviceType,
    });
    render();
  });

  document.getElementById('btn-toggle-guide')?.addEventListener('click', () => {
    showSetupGuide = !showSetupGuide;
    render();
  });

  document.getElementById('btn-add-conn')?.addEventListener('click', async () => {
    if (addDeviceType === 'custom') {
      snap = await window.lteBridge.addConnection('custom', {
        label: customDraft.label || 'Custom',
        protocol: customDraft.protocol,
        path: customDraft.path || 'custom',
        ndiName: customDraft.ndiName || 'CUSTOM-IN',
      });
    } else {
      snap = await window.lteBridge.addConnection(addDeviceType);
    }
    syncPickerFromSettings();
    await refreshQr();
    render();
  });

  const customLabel = document.getElementById('customLabel') as HTMLInputElement | null;
  customLabel?.addEventListener('change', () => {
    customDraft.label = customLabel.value;
  });
  const customProtocol = document.getElementById('customProtocol') as HTMLSelectElement | null;
  customProtocol?.addEventListener('change', () => {
    customDraft.protocol = customProtocol.value as StreamProtocol;
  });
  const customPath = document.getElementById('customPath') as HTMLInputElement | null;
  customPath?.addEventListener('change', () => {
    customDraft.path = customPath.value;
  });
  const customNdi = document.getElementById('customNdi') as HTMLInputElement | null;
  customNdi?.addEventListener('change', () => {
    customDraft.ndiName = customNdi.value;
  });

  const editLabel = document.getElementById('editLabel') as HTMLInputElement | null;
  editLabel?.addEventListener('change', async () => {
    const id = editLabel.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { label: editLabel.value || '연결' });
    await refreshQr();
    render();
  });
  const editNdi = document.getElementById('editNdi') as HTMLInputElement | null;
  editNdi?.addEventListener('change', async () => {
    const id = editNdi.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { ndiName: editNdi.value || 'CUSTOM-IN' });
    await refreshQr();
    render();
  });
  const editProtocol = document.getElementById('editProtocol') as HTMLSelectElement | null;
  editProtocol?.addEventListener('change', async () => {
    const id = editProtocol.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, {
      protocol: editProtocol.value as StreamProtocol,
    });
    await refreshQr();
    render();
  });
  const editPath = document.getElementById('editPath') as HTMLInputElement | null;
  editPath?.addEventListener('change', async () => {
    const id = editPath.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { path: editPath.value || 'custom' });
    await refreshQr();
    render();
  });

  document.getElementById('btn-copy-qr')?.addEventListener('click', async () => {
    if (!qrJson) return;
    await window.lteBridge.copyText(qrJson);
    copyFlash = 'QR JSON 복사됨';
    render();
    setTimeout(() => {
      copyFlash = '';
      render();
    }, 1500);
  });

  document.getElementById('btn-copy-pub')?.addEventListener('click', async () => {
    let url = '';
    try {
      if (qrJson) {
        const j = JSON.parse(qrJson) as { rtmpUrl?: string; srtUrl?: string };
        url = j.rtmpUrl || j.srtUrl || '';
      }
    } catch {
      /* ignore */
    }
    if (!url) {
      const c = selectedConn();
      const u = c && snap?.urls.connections.find((x) => x.connectionId === c.id);
      url = u?.publishUrl || '';
    }
    if (!url) return;
    await window.lteBridge.copyText(url);
    copyFlash = '게시 URL 복사됨';
    render();
    setTimeout(() => {
      copyFlash = '';
      render();
    }, 1500);
  });
}

async function boot(): Promise<void> {
  snap = await window.lteBridge.getState();
  syncPickerFromSettings();
  if (snap.network.lanIp) qrHostChoice = 'lan';
  else if (snap.network.tailscaleIp) qrHostChoice = 'tailscale';
  await refreshQr();
  render();
  window.lteBridge.onUpdate(async (s) => {
    snap = s;
    syncPickerFromSettings();
    await refreshQr();
    render();
  });
}

void boot();
