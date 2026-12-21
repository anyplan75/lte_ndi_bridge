import './styles.css';
import QRCode from 'qrcode';
import type { CompanyId } from '../shared/deviceCatalog';
import {
  DEVICE_COMPANIES,
  companyIdForDevice,
  connectionFromPreset,
  formatSetupGuide,
  getProduct,
  productsForCompany,
  type BridgeConnection,
  type DeviceTypeId,
  type StreamProtocol,
} from '../shared/devicePresets';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type BridgeMode,
  type BridgeSnapshot,
  type ChannelLed,
  type LatencyMs,
} from '../shared/types';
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
      refreshNetwork: () => Promise<BridgeSnapshot>;
      onUpdate: (cb: (s: BridgeSnapshot) => void) => () => void;
      copyText: (text: string) => Promise<void>;
    };
  }
}

type ModalKind = null | 'server' | 'help' | 'add' | 'qr' | 'card';

const root = document.getElementById('app')!;
let snap: BridgeSnapshot | null = null;
let copyFlash = '';
let modal: ModalKind = null;
let modalConnId: string | null = null;
let qrDataUrl = '';
let qrJson = '';
let qrPublishUrl = '';
let qrNote = '';
let qrModeLabel = '';
let qrHostChoice: QrHostChoice = 'lan';
let qrCustomHost = '';
let addDraft = { label: '', ndiName: '' };
let cardPresetCompany: CompanyId = 'apple';
let cardPresetDevice: DeviceTypeId = 'iphone';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function modeOf(s: AppSettings): 'direct' | 'relay' {
  return s.mode === 'direct' ? 'direct' : 'relay';
}

function findConn(id: string | null): BridgeConnection | null {
  if (!snap || !id) return null;
  return snap.settings.connections.find((c) => c.id === id) || null;
}

/** 메트릭이 살아 있으면 프리뷰·배지를 LIVE로 (ffmpeg 재기동 중 재연결 LED에 stuck 방지) */
function hasSignal(led: ChannelLed, bitrateKbps: number): boolean {
  return led === 'streaming' || bitrateKbps > 0;
}

function ledLabel(led: ChannelLed, bitrateKbps = 0): string {
  if (hasSignal(led, bitrateKbps)) return 'LIVE';
  if (led === 'reconnecting') return '재연결 중';
  if (led === 'auth_failed') return '오류';
  return '대기';
}

function badgeClass(led: ChannelLed, bitrateKbps = 0): string {
  if (hasSignal(led, bitrateKbps)) return 'badge live';
  if (led === 'reconnecting') return 'badge reconnect';
  if (led === 'auth_failed') return 'badge error';
  return 'badge';
}

/** 신호 품질 → 카드 테두리 */
function signalClass(led: ChannelLed, bitrateKbps: number, running: boolean, enabled: boolean): string {
  if (!enabled) return '';
  if (hasSignal(led, bitrateKbps) && bitrateKbps > 0) return 'signal-ok';
  if (hasSignal(led, bitrateKbps)) return 'signal-warn';
  if (led === 'reconnecting') return 'signal-warn';
  if (led === 'auth_failed') return 'signal-err';
  if (running) return 'signal-warn';
  return '';
}

function serverDotClass(s: BridgeSnapshot): string {
  const top = modeOf(s.settings);
  if (top === 'direct') {
    if (s.localRelayRunning) return 'bc-status-dot ok';
    if (s.settings.running) return 'bc-status-dot warn pulse';
    return 'bc-status-dot';
  }
  if (s.authBanner) return 'bc-status-dot err';
  if (s.settings.running) return 'bc-status-dot ok';
  if (s.settings.tenantId && s.settings.token) return 'bc-status-dot warn';
  return 'bc-status-dot';
}

function serverStatusText(s: BridgeSnapshot): string {
  const top = modeOf(s.settings);
  if (top === 'direct') {
    if (s.localRelayRunning) return 'Direct 연결';
    if (s.settings.running) return 'Direct 기동 중';
    return 'Direct 대기';
  }
  if (s.authBanner) return 'Relay 오류';
  if (s.settings.running) return 'Relay 연결';
  return 'Relay 대기';
}

function meterLevels(led: ChannelLed, bitrateKbps: number): number {
  if (led !== 'streaming') return 0;
  if (bitrateKbps <= 0) return 2;
  if (bitrateKbps < 800) return 3;
  if (bitrateKbps < 2500) return 5;
  if (bitrateKbps < 5000) return 7;
  return 8;
}

async function buildQrFor(conn: BridgeConnection): Promise<void> {
  if (!snap) return;
  const product = getProduct(conn.deviceType);
  const payload = buildConnectQrForConnection({
    settings: snap.settings,
    network: snap.network,
    connection: conn,
    hostChoice: qrHostChoice,
    customHost: qrCustomHost,
    recommendedBitrateKbps:
      conn.recommendedBitrateKbps ?? product.bridgeDefaults.recommendedBitrateKbps,
  });
  qrJson = qrToJson(payload);
  qrNote = payload.note || '';
  qrModeLabel = payload.mode === 'direct' ? 'Direct LAN' : 'Relay';
  try {
    const j = JSON.parse(qrJson) as { rtmpUrl?: string; srtUrl?: string };
    qrPublishUrl = j.rtmpUrl || j.srtUrl || '';
  } catch {
    qrPublishUrl = '';
  }
  try {
    qrDataUrl = await QRCode.toDataURL(qrJson, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 280,
      color: { dark: '#121212', light: '#ffffff' },
    });
  } catch {
    qrDataUrl = '';
  }
}

function closeModal(): void {
  modal = null;
  modalConnId = null;
  qrDataUrl = '';
  qrJson = '';
  qrPublishUrl = '';
  qrNote = '';
  qrModeLabel = '';
}

function flash(msg: string): void {
  copyFlash = msg;
  render();
  setTimeout(() => {
    copyFlash = '';
    render();
  }, 1400);
}

function render(): void {
  if (!snap) {
    root.innerHTML = `<div class="bc-main"><p class="text-mute text-sm">불러오는 중…</p></div>`;
    return;
  }

  const { settings: st, channels, network } = snap;
  const topMode = modeOf(st);

  root.innerHTML = `
  <header class="bc-header">
    <div class="bc-header-left">
      <span class="bc-brand">LTE-NDI Bridge</span>
      <div class="bc-seg" id="mode-seg">
        <button type="button" data-top="direct" class="${topMode === 'direct' ? 'active' : ''}">Direct</button>
        <button type="button" data-top="relay" class="${topMode === 'relay' ? 'active' : ''}">Relay</button>
      </div>
    </div>
    <div class="bc-header-center">
      <span class="${serverDotClass(snap)}" title="서버 상태"></span>
      <span class="text-xs text-mute whitespace-nowrap">${esc(serverStatusText(snap))}</span>
      <div class="bc-seg" id="latency">
        ${([250, 500, 1000] as LatencyMs[])
          .map(
            (ms) =>
              `<button type="button" data-lat="${ms}" class="${st.latencyMs === ms ? 'active' : ''}">${ms}ms</button>`,
          )
          .join('')}
      </div>
    </div>
    <div class="bc-header-right">
      <button type="button" class="bc-icon-btn" id="btn-server" title="서버 설정">⚙</button>
      <button type="button" class="bc-icon-btn" id="btn-help" title="도움말">?</button>
      <button type="button" id="btn-run" class="bc-run-btn ${st.running ? 'stop' : 'start'}">
        ${st.running ? '전체 중지' : '전체 시작'}
      </button>
    </div>
  </header>

  ${
    snap.authBanner
      ? `<div class="banner" style="margin-top:10px">${esc(snap.authBanner)}</div>`
      : ''
  }

  <main class="bc-main">
    <div class="bc-grid">
      ${st.connections.map((c) => cameraCard(c, channels[c.id], st.running, st.latencyMs)).join('')}
      <button type="button" class="add-card" id="btn-open-add">
        <span class="plus">+</span>
        <span class="label">카메라 추가</span>
      </button>
    </div>
  </main>

  ${modalMarkup()}
  ${copyFlash ? `<div class="flash">${esc(copyFlash)}</div>` : ''}
  `;

  bind();
}

function cameraCard(
  c: BridgeConnection,
  ch: BridgeSnapshot['channels'][string] | undefined,
  running: boolean,
  latencyMs: number,
): string {
  const led = ch?.led || 'idle';
  const stats = ch?.stats || { resolution: '—', fps: 0, bitrateKbps: 0 };
  const liveUi = hasSignal(led, stats.bitrateKbps);
  const levels = meterLevels(liveUi ? 'streaming' : led, stats.bitrateKbps);
  const signal = signalClass(led, stats.bitrateKbps, running, c.enabled);
  const res =
    stats.resolution && stats.resolution !== '—'
      ? stats.resolution
      : c.width && c.height
        ? `${c.width}x${c.height}`
        : '—';
  const fps = stats.fps || c.fps || '—';
  const br = stats.bitrateKbps ? `${stats.bitrateKbps}` : '—';

  return `
  <article class="cam-card ${signal}" data-cam="${esc(c.id)}">
    <div class="cam-card-top">
      <div class="min-w-0">
        <div class="${badgeClass(led, stats.bitrateKbps)}" data-badge><span class="dot"></span><span data-badge-label>${ledLabel(led, stats.bitrateKbps)}</span></div>
        <div class="cam-title mt-1 truncate">${esc(c.label)}</div>
        <div class="cam-ndi truncate">${esc(c.ndiName)}</div>
      </div>
      <div class="cam-actions">
        <button type="button" data-qr="${esc(c.id)}">QR</button>
        <button type="button" data-card="${esc(c.id)}">설정</button>
        <button type="button" class="danger" data-remove="${esc(c.id)}">삭제</button>
      </div>
    </div>
    <div class="cam-preview-row">
      <div class="cam-preview ${liveUi ? 'live' : ''}${ch?.previewJpeg ? ' has-frame' : ''}" data-preview-box>
        ${
          ch?.previewJpeg
            ? `<img class="preview-frame" data-preview="${esc(c.id)}" src="${ch.previewJpeg}" alt="" />`
            : liveUi
              ? `<span class="preview-label">디코드 중…</span>`
              : `<span class="preview-label">${c.enabled ? '신호 대기' : 'NDI 꺼짐'}</span>`
        }
      </div>
      <div class="audio-meter ${liveUi ? 'on' : ''}" data-meter aria-hidden="true">
        ${Array.from({ length: 8 }, (_, i) => {
          const on = i < levels;
          const warn = i >= 6;
          return `<span class="${on ? (warn ? 'warn' : 'active') : ''}"></span>`;
        }).join('')}
      </div>
    </div>
    <div class="cam-metrics">
      <span><b data-m="res">${esc(String(res))}</b></span>
      <span>|</span>
      <span><b data-m="fps">${esc(String(fps))}</b> fps</span>
      <span>|</span>
      <span><b data-m="kbps">${esc(String(br))}</b> kbps</span>
      <span>|</span>
      <span><b data-m="lat">${latencyMs}</b> ms</span>
    </div>
    ${
      ch?.lastError && !liveUi
        ? `<div class="text-[11px] text-amber-400/90 mt-1 truncate" title="${esc(ch.lastError)}">${esc(ch.lastError)}</div>`
        : ''
    }
    <div class="cam-footer">
      <label class="ndi-toggle">
        <input type="checkbox" data-ndi="${esc(c.id)}" ${c.enabled ? 'checked' : ''} />
        NDI ${c.enabled ? 'ON' : 'OFF'}
      </label>
      <span class="text-[11px] text-mute font-mono">${esc(c.protocol.toUpperCase())}/${esc(c.path)}</span>
    </div>
  </article>`;
}

function modalMarkup(): string {
  if (!modal || !snap) return '';
  if (modal === 'server') return serverModal();
  if (modal === 'help') return helpModal();
  if (modal === 'add') return addModal();
  if (modal === 'qr') return qrModal();
  if (modal === 'card') return cardModal();
  return '';
}

function serverModal(): string {
  const st = snap!.settings;
  const topMode = modeOf(st);
  const net = snap!.network;
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal wide" role="dialog" aria-label="서버 설정">
      <h2>서버 설정</h2>
      <p class="sub">호스트·계정·모드 세부 설정</p>

      ${
        topMode === 'relay'
          ? `
        <div class="bc-seg mb-3" id="relay-sub">
          <button type="button" data-relay="relay-default" class="${st.mode === 'relay-default' ? 'active' : ''}">기본(Oracle)</button>
          <button type="button" data-relay="relay-custom" class="${st.mode === 'relay-custom' ? 'active' : ''}">전용 서버</button>
        </div>
        <div class="row-2">
          <label class="field">테넌트 ID
            <input id="tenant" value="${esc(st.tenantId)}" placeholder="demo_user" autocomplete="off" />
          </label>
          <label class="field">토큰
            <input id="token" type="password" value="${esc(st.token)}" placeholder="구독 토큰" autocomplete="off" />
          </label>
        </div>
        ${
          st.mode === 'relay-custom'
            ? `
          <label class="field">서버 호스트
            <input id="customHost" value="${esc(st.customHost)}" />
          </label>
          <div class="row-2">
            <label class="field">SRT 포트
              <input id="customSrt" type="number" value="${st.customSrtPort}" />
            </label>
            <label class="field">RTMP 포트
              <input id="customRtmp" type="number" value="${st.customRtmpPort}" />
            </label>
          </div>`
            : `<p class="text-xs text-mute mb-2">기본 Relay: ${esc(snap!.urls.advertiseHost)}</p>`
        }`
          : `
        <p class="text-xs text-mute mb-2">LAN ${esc(net.lanIp || '—')} · Tailscale ${esc(net.tailscaleIp || '—')} · MediaMTX ${snap!.localRelayRunning ? '실행 중' : '대기'}</p>
        <label class="field">QR 호스트
          <select id="qrHostChoice">
            <option value="lan" ${qrHostChoice === 'lan' ? 'selected' : ''}>LAN ${esc(net.lanIp || '없음')}</option>
            <option value="tailscale" ${qrHostChoice === 'tailscale' ? 'selected' : ''}>Tailscale ${esc(net.tailscaleIp || '없음')}</option>
            <option value="custom" ${qrHostChoice === 'custom' ? 'selected' : ''}>직접 입력</option>
          </select>
        </label>
        <label class="field">직접 호스트 (DDNS 등)
          <input id="qrCustomHost" value="${esc(qrCustomHost)}" placeholder="studio.example.com" ${qrHostChoice !== 'custom' ? 'disabled' : ''} />
        </label>`
      }

      <div class="modal-actions">
        <button type="button" class="btn" data-close-modal>닫기</button>
      </div>
    </div>
  </div>`;
}

function helpModal(): string {
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal wide" role="dialog" aria-label="도움말">
      <h2>도움말</h2>
      <p class="sub">현장 빠른 안내</p>
      <div class="help-body"><strong>Direct</strong>
같은 Wi‑Fi/유선에서 폰·인코더 → 이 Mac/PC → NDI.
Tailscale만으로는 다른 PC가 NDI를 못 볼 수 있음. 방화벽에서 Bridge 허용.

<strong>Relay</strong>
LTE 현장에서 Oracle(또는 전용) 서버로 송출. 서버 설정에 테넌트·토큰 입력.

<strong>카메라 추가</strong>
이름 + NDI 출력명만 입력하면 즉시 생성. 기기 프리셋은 카드「설정」고급에서.

<strong>QR</strong>
카드의 QR → Cam Sender 스캔. 주소 복사로 수동 입력도 가능.

<strong>NDI ON/OFF</strong>
카드 하단 토글. OFF면 해당 채널 송출·디코드 중지.

<strong>지연 버퍼</strong>
헤더 250/500/1000ms. SRT·안정성 우선이면 500~1000.</div>
      <div class="modal-actions">
        <button type="button" class="btn" data-close-modal>닫기</button>
      </div>
    </div>
  </div>`;
}

function addModal(): string {
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal" role="dialog" aria-label="카메라 추가">
      <h2>카메라 추가</h2>
      <p class="sub">이름·NDI만 입력 · 기본 프리셋 자동</p>
      <label class="field">이름
        <input id="addLabel" value="${esc(addDraft.label)}" placeholder="예: CAM1" autofocus />
      </label>
      <label class="field">NDI 출력명
        <input id="addNdi" value="${esc(addDraft.ndiName)}" placeholder="예: CAM1-IN" />
      </label>
      <div class="modal-actions">
        <button type="button" class="btn" data-close-modal>취소</button>
        <button type="button" class="btn primary" id="btn-add-confirm">추가</button>
      </div>
    </div>
  </div>`;
}

function qrModal(): string {
  const conn = findConn(modalConnId);
  if (!conn) return '';
  const fallbackNote = qrNote.includes('토큰 없음');
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal" role="dialog" aria-label="QR 연결">
      <h2>QR 연결</h2>
      <p class="sub">${esc(conn.label)} · ${esc(conn.ndiName)} · ${esc(qrModeLabel || modeOf(snap!.settings))}</p>
      ${
        fallbackNote
          ? `<div class="banner" style="margin-bottom:10px">Relay 토큰이 없어 Direct LAN QR로 표시합니다. 현장은 Direct가 기본입니다.</div>`
          : ''
      }
      ${
        conn.deviceType !== 'iphone' &&
        conn.deviceType !== 'galaxy' &&
        conn.deviceType !== 'android-phone'
          ? `<div class="banner" style="margin-bottom:10px">Cam Sender는 <b>iPhone/Galaxy</b> 카드 QR을 스캔하세요. 이 QR은 ${esc(conn.label)} 장비용입니다.</div>`
          : ''
      }
      ${
        snap!.network.lanIp
          ? `<p class="text-xs text-mute mb-2">브리지 LAN: <b class="text-white">${esc(snap!.network.lanIp)}</b>${
              snap!.settings.running ? '' : ' · MediaMTX가 떠 있으면「전체 시작」전에도 송출 가능'
            }</p>`
          : `<div class="banner" style="margin-bottom:10px">LAN IP를 못 찾았습니다. Wi‑Fi/유선 연결을 확인하세요.</div>`
      }
      <div class="qr-box">
        ${qrDataUrl ? `<img src="${qrDataUrl}" alt="연결 QR" />` : `<span class="text-mute text-xs">생성 중…</span>`}
      </div>
      ${
        qrPublishUrl
          ? `<p class="text-xs font-mono text-mute break-all mb-2">${esc(qrPublishUrl)}</p>`
          : `<p class="text-xs text-mute mb-2">유효한 게시 URL이 없습니다. Direct로 바꾸거나 Relay 토큰을 입력하세요.</p>`
      }
      ${qrNote && !fallbackNote ? `<p class="text-xs text-mute mb-2">${esc(qrNote)}</p>` : ''}
      <div class="modal-actions" style="justify-content:space-between">
        <button type="button" class="btn" id="btn-copy-url" ${qrPublishUrl ? '' : 'disabled'}>주소 복사</button>
        <button type="button" class="btn" data-close-modal>닫기</button>
      </div>
      <details class="adv-block">
        <summary>고급 · QR JSON</summary>
        <pre class="adv-json">${esc(qrJson || '—')}</pre>
        <button type="button" class="btn mt-2" id="btn-copy-json">JSON 복사</button>
      </details>
    </div>
  </div>`;
}

function cardModal(): string {
  const conn = findConn(modalConnId);
  if (!conn || !snap) return '';
  const product = getProduct(conn.deviceType);
  const products = productsForCompany(cardPresetCompany);
  const guide = formatSetupGuide(getProduct(cardPresetDevice));
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal wide" role="dialog" aria-label="카메라 설정">
      <h2>카메라 설정</h2>
      <p class="sub">${esc(conn.label)}</p>
      <div class="row-2">
        <label class="field">이름
          <input id="editLabel" data-conn="${esc(conn.id)}" value="${esc(conn.label)}" />
        </label>
        <label class="field">NDI 이름
          <input id="editNdi" data-conn="${esc(conn.id)}" value="${esc(conn.ndiName)}" />
        </label>
      </div>
      ${
        conn.deviceType === 'custom' || product.editable
          ? `<div class="row-2">
          <label class="field">프로토콜
            <select id="editProtocol" data-conn="${esc(conn.id)}">
              <option value="srt" ${conn.protocol === 'srt' ? 'selected' : ''}>SRT</option>
              <option value="rtmp" ${conn.protocol === 'rtmp' ? 'selected' : ''}>RTMP</option>
            </select>
          </label>
          <label class="field">경로
            <input id="editPath" data-conn="${esc(conn.id)}" value="${esc(conn.path)}" />
          </label>
        </div>`
          : `<p class="text-xs text-mute mb-2">${esc(conn.protocol.toUpperCase())} · ${esc(conn.path)} · ${conn.width || product.bridgeDefaults.width}x${conn.height || product.bridgeDefaults.height}@${conn.fps || product.bridgeDefaults.fps}</p>`
      }

      <details class="adv-block">
        <summary>고급 · 기기 프리셋</summary>
        <div class="row-2 mt-2">
          <label class="field">회사
            <select id="cardCompany">
              ${DEVICE_COMPANIES.map(
                (c) =>
                  `<option value="${c.id}" ${cardPresetCompany === c.id ? 'selected' : ''}>${esc(c.label)}</option>`,
              ).join('')}
            </select>
          </label>
          <label class="field">제품
            <select id="cardDevice">
              ${products
                .map(
                  (p) =>
                    `<option value="${p.id}" ${cardPresetDevice === p.id ? 'selected' : ''}>${esc(p.label)}</option>`,
                )
                .join('')}
            </select>
          </label>
        </div>
        <button type="button" class="btn mb-2" id="btn-apply-preset">이 프리셋 적용</button>
        <div class="help-body" style="max-height:160px;overflow:auto">${esc(guide)}</div>
      </details>

      <div class="modal-actions">
        <button type="button" class="btn" data-close-modal>닫기</button>
      </div>
    </div>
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
      snap = await window.lteBridge.refreshNetwork();
      if (modal === 'qr' && modalConnId) {
        const conn = findConn(modalConnId);
        if (conn) await buildQrFor(conn);
      }
      render();
    });
  });

  document.querySelectorAll('[data-lat]').forEach((el) => {
    el.addEventListener('click', async () => {
      const latencyMs = Number((el as HTMLElement).dataset.lat) as LatencyMs;
      // onUpdate soft-patch가 버튼·카드 ms만 갱신 — 여기서 render() 하면 카드 리마운트로 프리뷰/메트릭이 흔들림
      snap = await window.lteBridge.updateSettings({ latencyMs });
    });
  });

  document.getElementById('btn-server')?.addEventListener('click', () => {
    modal = 'server';
    render();
  });

  document.getElementById('btn-help')?.addEventListener('click', () => {
    modal = 'help';
    render();
  });

  document.getElementById('btn-open-add')?.addEventListener('click', () => {
    const n = (snap?.settings.connections.length || 0) + 1;
    addDraft = { label: `CAM${n}`, ndiName: `CAM${n}-IN` };
    modal = 'add';
    render();
  });

  document.querySelectorAll('.modal-backdrop').forEach((el) => {
    el.addEventListener('click', (ev) => {
      if (ev.target !== el) return;
      closeModal();
      render();
    });
  });
  document.querySelectorAll('button[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => {
      closeModal();
      render();
    });
  });

  document.querySelectorAll('[data-qr]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.qr!;
      const conn = findConn(id);
      if (!conn) return;
      // 전체 시작 전이어도 LAN IP가 QR에 맞게 들어가도록 먼저 갱신
      snap = await window.lteBridge.refreshNetwork();
      snap = await window.lteBridge.selectConnection(id);
      modalConnId = id;
      modal = 'qr';
      const fresh = findConn(id) || conn;
      await buildQrFor(fresh);
      render();
    });
  });

  document.querySelectorAll('[data-card]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.card!;
      const conn = findConn(id);
      if (!conn) return;
      snap = await window.lteBridge.selectConnection(id);
      modalConnId = id;
      cardPresetCompany = companyIdForDevice(conn.deviceType);
      cardPresetDevice = conn.deviceType;
      modal = 'card';
      render();
    });
  });

  document.querySelectorAll('[data-remove]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.remove!;
      snap = await window.lteBridge.removeConnection(id);
      if (modalConnId === id) closeModal();
      render();
    });
  });

  document.querySelectorAll('[data-ndi]').forEach((el) => {
    el.addEventListener('change', async () => {
      const id = (el as HTMLElement).dataset.ndi!;
      const on = (el as HTMLInputElement).checked;
      snap = await window.lteBridge.updateConnection(id, { enabled: on });
      render();
    });
  });

  // —— 서버 모달 ——
  document.querySelectorAll('[data-relay]').forEach((el) => {
    el.addEventListener('click', async () => {
      const mode = (el as HTMLElement).dataset.relay as BridgeMode;
      snap = await window.lteBridge.updateSettings({ mode });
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
  customSrt?.addEventListener('change', () =>
    void saveField({ customSrtPort: Number(customSrt.value) || 8890 }),
  );
  const customRtmp = document.getElementById('customRtmp') as HTMLInputElement | null;
  customRtmp?.addEventListener('change', () =>
    void saveField({ customRtmpPort: Number(customRtmp.value) || 1935 }),
  );

  const qrHostEl = document.getElementById('qrHostChoice') as HTMLSelectElement | null;
  qrHostEl?.addEventListener('change', async () => {
    qrHostChoice = qrHostEl.value as QrHostChoice;
    render();
  });
  const qrCustomEl = document.getElementById('qrCustomHost') as HTMLInputElement | null;
  qrCustomEl?.addEventListener('change', async () => {
    qrCustomHost = qrCustomEl.value;
    render();
  });

  // —— 추가 모달 ——
  const addLabel = document.getElementById('addLabel') as HTMLInputElement | null;
  addLabel?.addEventListener('input', () => {
    addDraft.label = addLabel.value;
  });
  const addNdi = document.getElementById('addNdi') as HTMLInputElement | null;
  addNdi?.addEventListener('input', () => {
    addDraft.ndiName = addNdi.value;
  });

  document.getElementById('btn-add-confirm')?.addEventListener('click', async () => {
    // 현장 Cam 기본은 iPhone RTMP. lastDeviceType이 LiveU여도 폰 path를 씀.
    const last = snap!.settings.lastDeviceTypeId;
    const phoneTypes = new Set(['iphone', 'galaxy', 'android-phone']);
    const baseType = (phoneTypes.has(last || '') ? last : 'iphone') as DeviceTypeId;
    const label = addDraft.label.trim() || 'CAM';
    const ndiName = addDraft.ndiName.trim() || `${label}-IN`;
    const preset = getProduct(baseType);
    // 폰 카드는 프리셋 path 유지(라벨 CAM → path cam 금지). Cam QR·MediaMTX·NDI가 어긋남.
    const isPhone = phoneTypes.has(baseType);
    const path = isPhone
      ? preset.bridgeDefaults.path
      : label
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'custom';
    snap = await window.lteBridge.addConnection(baseType, {
      label,
      ndiName,
      path,
    });
    closeModal();
    render();
  });

  // —— QR 모달 ——
  document.getElementById('btn-copy-url')?.addEventListener('click', async () => {
    const url =
      qrPublishUrl ||
      (() => {
        const c = findConn(modalConnId);
        const u = c && snap?.urls.connections.find((x) => x.connectionId === c.id);
        return u?.publishUrl || '';
      })();
    if (!url) return;
    await window.lteBridge.copyText(url);
    flash('주소 복사됨');
  });
  document.getElementById('btn-copy-json')?.addEventListener('click', async () => {
    if (!qrJson) return;
    await window.lteBridge.copyText(qrJson);
    flash('JSON 복사됨');
  });

  // —— 카드 설정 ——
  const editLabel = document.getElementById('editLabel') as HTMLInputElement | null;
  editLabel?.addEventListener('change', async () => {
    const id = editLabel.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { label: editLabel.value || '연결' });
    render();
  });
  const editNdi = document.getElementById('editNdi') as HTMLInputElement | null;
  editNdi?.addEventListener('change', async () => {
    const id = editNdi.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { ndiName: editNdi.value || 'CUSTOM-IN' });
    render();
  });
  const editProtocol = document.getElementById('editProtocol') as HTMLSelectElement | null;
  editProtocol?.addEventListener('change', async () => {
    const id = editProtocol.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, {
      protocol: editProtocol.value as StreamProtocol,
    });
    render();
  });
  const editPath = document.getElementById('editPath') as HTMLInputElement | null;
  editPath?.addEventListener('change', async () => {
    const id = editPath.dataset.conn!;
    snap = await window.lteBridge.updateConnection(id, { path: editPath.value || 'custom' });
    render();
  });

  const cardCompany = document.getElementById('cardCompany') as HTMLSelectElement | null;
  cardCompany?.addEventListener('change', () => {
    cardPresetCompany = cardCompany.value as CompanyId;
    cardPresetDevice = productsForCompany(cardPresetCompany)[0]!.id;
    render();
  });
  const cardDevice = document.getElementById('cardDevice') as HTMLSelectElement | null;
  cardDevice?.addEventListener('change', () => {
    cardPresetDevice = cardDevice.value as DeviceTypeId;
    cardPresetCompany = companyIdForDevice(cardPresetDevice);
    render();
  });

  document.getElementById('btn-apply-preset')?.addEventListener('click', async () => {
    const id = modalConnId;
    if (!id) return;
    const p = getProduct(cardPresetDevice);
    const d = p.bridgeDefaults;
    snap = await window.lteBridge.updateConnection(id, {
      deviceType: cardPresetDevice,
      protocol: d.protocol,
      path: d.path,
      ndiName: d.ndiName,
      recommendedBitrateKbps: d.recommendedBitrateKbps,
      width: d.width,
      height: d.height,
      fps: d.fps,
      label: p.label,
    });
    snap = await window.lteBridge.updateSettings({
      lastCompanyId: cardPresetCompany,
      lastDeviceTypeId: cardPresetDevice,
    });
    flash('프리셋 적용됨');
  });
}

/** Electron 없이 Vite만 띄울 때 미리보기용 목 */
async function ensureBridge(): Promise<void> {
  if (window.lteBridge) return;
  let settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    connections: [
      connectionFromPreset('iphone', { label: 'CAM1', ndiName: 'CAM1-IN' }),
      {
        ...connectionFromPreset('liveu'),
        enabled: true,
      },
      connectionFromPreset('vidiu-go'),
    ],
  };
  const channels: BridgeSnapshot['channels'] = {
    [settings.connections[0]!.id]: {
      id: settings.connections[0]!.id,
      led: 'streaming',
      stats: { resolution: '1280x720', fps: 30, bitrateKbps: 3200 },
      label: settings.connections[0]!.label,
      ndiName: settings.connections[0]!.ndiName,
    },
    [settings.connections[1]!.id]: {
      id: settings.connections[1]!.id,
      led: 'reconnecting',
      stats: { resolution: '1920x1080', fps: 0, bitrateKbps: 0 },
      label: settings.connections[1]!.label,
      ndiName: settings.connections[1]!.ndiName,
    },
    [settings.connections[2]!.id]: {
      id: settings.connections[2]!.id,
      led: 'idle',
      stats: { resolution: '—', fps: 0, bitrateKbps: 0 },
      label: settings.connections[2]!.label,
      ndiName: settings.connections[2]!.ndiName,
    },
  };
  const listeners: Array<(s: BridgeSnapshot) => void> = [];
  const snapOf = (): BridgeSnapshot => ({
    settings,
    channels,
    network: { lanIp: '192.168.10.20', tailscaleIp: '100.100.8.84', publicIp: null },
    urls: {
      advertiseHost: '129.225.203.47',
      connections: settings.connections.map((c) => ({
        connectionId: c.id,
        label: c.label,
        protocol: c.protocol,
        publishUrl: `rtmp://192.168.10.20:1935/${c.path}`,
        localReadUrl: `rtmp://127.0.0.1:1935/${c.path}`,
      })),
      liveuSrt: '',
      vidiuRtmp: '',
      readLiveuSrt: '',
      readVidiuSrt: '',
    },
    authBanner: null,
    localRelayRunning: true,
  });
  const push = () => {
    const s = snapOf();
    listeners.forEach((cb) => cb(s));
    return s;
  };
  window.lteBridge = {
    getState: async () => snapOf(),
    updateSettings: async (p) => {
      settings = { ...settings, ...p };
      return push();
    },
    start: async () => {
      settings = { ...settings, running: true };
      return push();
    },
    stop: async () => {
      settings = { ...settings, running: false };
      return push();
    },
    addConnection: async (deviceType, overrides) => {
      const conn = connectionFromPreset(deviceType, overrides);
      if (overrides?.label) conn.label = overrides.label;
      if (overrides?.ndiName) conn.ndiName = overrides.ndiName;
      if (overrides?.path) conn.path = overrides.path;
      settings = {
        ...settings,
        connections: [...settings.connections, conn],
        selectedConnectionId: conn.id,
      };
      channels[conn.id] = {
        id: conn.id,
        led: 'idle',
        stats: { resolution: '—', fps: 0, bitrateKbps: 0 },
      };
      return push();
    },
    updateConnection: async (id, patch) => {
      settings = {
        ...settings,
        connections: settings.connections.map((c) => (c.id === id ? { ...c, ...patch, id } : c)),
      };
      return push();
    },
    removeConnection: async (id) => {
      if (settings.connections.length <= 1) return snapOf();
      settings = {
        ...settings,
        connections: settings.connections.filter((c) => c.id !== id),
      };
      delete channels[id];
      return push();
    },
    selectConnection: async (id) => {
      settings = { ...settings, selectedConnectionId: id };
      return push();
    },
    refreshNetwork: async () => push(),
    onUpdate: (cb) => {
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    copyText: async () => undefined,
  };
}

async function boot(): Promise<void> {
  await ensureBridge();
  snap = await window.lteBridge.getState();
  if (snap.network.lanIp) qrHostChoice = 'lan';
  else if (snap.network.tailscaleIp) qrHostChoice = 'tailscale';
  const last = snap.settings.lastDeviceTypeId;
  if (last) {
    cardPresetDevice = last;
    cardPresetCompany = companyIdForDevice(last);
  }
  render();
  window.lteBridge.onUpdate((s) => {
    const prev = snap;
    snap = s;
    // JPEG·메트릭·latency 단독 변경은 DOM soft-patch — 카드 리마운트 금지
    if (prev && softPatchSnapshot(prev, s)) return;
    render();
  });
}

/** settings/network/채널 골격이 같고 표시만 바뀌면 soft-patch 후 true */
function softPatchSnapshot(a: BridgeSnapshot, b: BridgeSnapshot): boolean {
  if (a.authBanner !== b.authBanner || a.localRelayRunning !== b.localRelayRunning) return false;
  if (JSON.stringify(a.network) !== JSON.stringify(b.network)) return false;

  const sa = a.settings;
  const sb = b.settings;
  // connections/mode/running 등 골격이 바뀌면 전체 리렌더
  if (
    sa.mode !== sb.mode ||
    sa.running !== sb.running ||
    sa.tenantId !== sb.tenantId ||
    sa.token !== sb.token ||
    JSON.stringify(sa.connections) !== JSON.stringify(sb.connections)
  ) {
    return false;
  }

  const ids = new Set([...Object.keys(a.channels), ...Object.keys(b.channels)]);
  for (const id of ids) {
    const x = a.channels[id];
    const y = b.channels[id];
    if (!x || !y) return false;
    // path 변경·에러 문구 출현/소멸은 레이아웃에 영향 → 전체 리렌더
    if (x.path !== y.path) return false;
    if (Boolean(x.lastError) !== Boolean(y.lastError) || x.lastError !== y.lastError) {
      // LIVE 중 에러 숨김/표시만이면 카드 하단 한 줄 — 안전하게 전체
      if (!hasSignal(y.led, y.stats.bitrateKbps) || !hasSignal(x.led, x.stats.bitrateKbps)) {
        return false;
      }
    }
  }

  // latency 버튼·카드 ms
  if (sa.latencyMs !== sb.latencyMs) {
    document.querySelectorAll('#latency [data-lat]').forEach((el) => {
      const ms = Number((el as HTMLElement).dataset.lat);
      el.classList.toggle('active', ms === sb.latencyMs);
    });
    document.querySelectorAll('[data-m="lat"]').forEach((el) => {
      el.textContent = String(sb.latencyMs);
    });
  }

  for (const id of ids) {
    const x = a.channels[id]!;
    const y = b.channels[id]!;
    const card = document.querySelector(
      `article.cam-card[data-cam="${CSS.escape(id)}"]`,
    ) as HTMLElement | null;
    if (!card) return false;

    const liveUi = hasSignal(y.led, y.stats.bitrateKbps);
    const prevLive = hasSignal(x.led, x.stats.bitrateKbps);

    const conn = sb.connections.find((c) => c.id === id);
    const enabled = conn?.enabled ?? true;

    // LED/LIVE 전환은 배지·프리뷰 라벨 클래스 필요 → soft로 처리 가능하면 패치
    if (x.led !== y.led || prevLive !== liveUi) {
      const badge = card.querySelector('[data-badge]');
      const label = card.querySelector('[data-badge-label]');
      if (badge && label) {
        badge.className = badgeClass(y.led, y.stats.bitrateKbps);
        label.textContent = ledLabel(y.led, y.stats.bitrateKbps);
      }
      card.className = `cam-card ${signalClass(y.led, y.stats.bitrateKbps, sb.running, enabled)}`;
      const meter = card.querySelector('[data-meter]');
      if (meter) meter.classList.toggle('on', liveUi);
      const box = card.querySelector('[data-preview-box]');
      if (box) box.classList.toggle('live', liveUi);
    }

    // 메트릭 숫자만 갱신 (리마운트 없음)
    const resEl = card.querySelector('[data-m="res"]');
    const fpsEl = card.querySelector('[data-m="fps"]');
    const kbpsEl = card.querySelector('[data-m="kbps"]');
    if (resEl && y.stats.resolution && y.stats.resolution !== '—') {
      resEl.textContent = y.stats.resolution;
    }
    if (fpsEl && y.stats.fps) fpsEl.textContent = String(y.stats.fps);
    if (kbpsEl) kbpsEl.textContent = y.stats.bitrateKbps ? String(y.stats.bitrateKbps) : '—';

    const levels = meterLevels(liveUi ? 'streaming' : y.led, y.stats.bitrateKbps);
    const meterSpans = card.querySelectorAll('[data-meter] > span');
    meterSpans.forEach((span, i) => {
      const on = i < levels;
      const warn = i >= 6;
      span.className = on ? (warn ? 'warn' : 'active') : '';
    });

    // JPEG: 기존 img.src만 교체. 없으면 한 번만 삽입(전체 render 회피)
    if (y.previewJpeg && y.previewJpeg !== x.previewJpeg) {
      const box = card.querySelector('[data-preview-box]');
      if (!box) return false;
      let img = box.querySelector(
        `img.preview-frame[data-preview="${CSS.escape(id)}"]`,
      ) as HTMLImageElement | null;
      if (!img) {
        box.classList.add('has-frame');
        box.innerHTML = `<img class="preview-frame" data-preview="${esc(id)}" alt="" />`;
        img = box.querySelector('img.preview-frame') as HTMLImageElement | null;
      }
      if (!img) return false;
      img.src = y.previewJpeg;
    } else if (!y.previewJpeg && x.previewJpeg) {
      // idle 등으로 프레임 제거
      return false;
    }
  }
  return true;
}

void boot();
