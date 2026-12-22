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
  LAN_UNSUPPORTED_KO,
  type AppSettings,
  type BridgeMode,
  type BridgeSnapshot,
  type ChannelLed,
  type IntercomAffiliation,
  type LatencyMs,
  type OutputLock,
} from '../shared/types';
import { INTERCOM_AFFILIATIONS, canJoinIntercom } from '../shared/intercomJoin';
import {
  buildConnectQrForConnection,
  qrToJson,
  relayCredentialsReady,
  type QrHostChoice,
} from '../shared/qrSchema';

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
      login: (id: string, password: string) => Promise<BridgeSnapshot>;
      logout: () => Promise<BridgeSnapshot>;
      selectIntercomRoom: (roomId: string) => Promise<BridgeSnapshot>;
      onUpdate: (cb: (s: BridgeSnapshot) => void) => () => void;
      onPreview: (cb: (id: string, jpeg: string) => void) => () => void;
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
let qrHostChoice: QrHostChoice = 'custom';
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

/** 메트릭이 살아 있으면 프리뷰·배지를 LIVE로 (ffmpeg 재기동 중 재연결 LED stuck 방지) */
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
  if (relayCredentialsReady(s.settings)) return 'bc-status-dot warn';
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
  qrModeLabel = '외부 Relay';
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
        <button type="button" data-top="relay" class="active" title="외부 LTE/5G Relay 전용">외부 Relay</button>
        <button type="button" data-top="direct" class="" title="${esc(LAN_UNSUPPORTED_KO)}">LAN(비권장)</button>
      </div>
    </div>
    <div class="bc-header-center">
      <span class="${serverDotClass(snap)}" title="서버 상태"></span>
      <span class="text-xs text-mute whitespace-nowrap">${esc(serverStatusText(snap))}</span>
      <div class="bc-seg" id="latency">
        ${([120, 250, 500, 1000] as LatencyMs[])
          .map(
            (ms) =>
              `<button type="button" data-lat="${ms}" class="${st.latencyMs === ms ? 'active' : ''}">${ms}ms</button>`,
          )
          .join('')}
      </div>
      <span class="text-xs text-mute whitespace-nowrap" id="delay-est" title="SRT 버퍼 + 디코드 여유">약 ${snap.estimatedDelayMs}ms</span>
      <div class="bc-seg" id="orient">
        <button type="button" data-lock="landscape" class="${st.outputLock !== 'portrait' ? 'active' : ''}">가로 고정</button>
        <button type="button" data-lock="portrait" class="${st.outputLock === 'portrait' ? 'active' : ''}">세로 고정</button>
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
      : `<p class="text-xs text-mute" style="margin:8px 16px 0">외부 LTE·5G·외부망 Relay 전용 · 같은 Wi‑Fi면 NDI를 쓰세요</p>`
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
  ${intercomFloatMarkup()}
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
      <div class="cam-preview ${snap?.settings.outputLock === 'portrait' ? 'portrait' : ''} ${liveUi ? 'live' : ''}${latestPreviewJpeg.get(c.id) ? ' has-frame' : ''}" data-preview-box>
        ${
          latestPreviewJpeg.get(c.id)
            ? `<img class="preview-frame" data-preview="${esc(c.id)}" src="${latestPreviewJpeg.get(c.id)}" alt="" />`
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
      <span><b data-m="lat">${stats.delayMs || latencyMs}</b> ms</span>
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

function intercomFloatMarkup(): string {
  const msg = snap?.intercomMessage;
  const status = snap?.intercomStatus || '';
  if (!snap?.settings.intercomEnabled) return '';
  const rooms = snap?.intercomRoomChoices || [];
  if (!msg && !status && !rooms.length) return '';
  const age = msg ? Date.now() - msg.at : 99999;
  const showMsg = msg && age < 12000;
  if (!showMsg && !status && !rooms.length) return '';
  return `
  <div class="intercom-float" id="intercom-float">
    ${status ? `<div class="intercom-float-status">${esc(status)}</div>` : ''}
    ${
      showMsg
        ? `<div class="intercom-float-msg"><b>${esc(msg!.nickname)}</b> ${esc(msg!.text)}</div>`
        : ''
    }
    ${
      (snap?.intercomRoomChoices || []).length
        ? `<div class="intercom-float-rooms">${(snap!.intercomRoomChoices || [])
            .map(
              (r) =>
                `<button type="button" class="btn" data-intercom-room="${esc(r.roomId)}">${esc(r.roomId)}</button>`,
            )
            .join('')}</div>`
        : ''
    }
  </div>`;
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

      <div class="banner" style="margin-bottom:10px">${esc(LAN_UNSUPPORTED_KO)}</div>
      <div class="bc-seg mb-3" id="relay-sub">
        <button type="button" data-relay="relay-default" class="${st.mode !== 'relay-custom' ? 'active' : ''}">기본(Oracle)</button>
        <button type="button" data-relay="relay-custom" class="${st.mode === 'relay-custom' ? 'active' : ''}">전용 서버</button>
      </div>
      ${
        relayCredentialsReady(st)
          ? `<div class="banner" style="margin-bottom:10px">로그인됨 · 아이디 <b>${esc(st.loginId || st.tenantId)}</b> · 연결 키는 앱이 보관합니다.</div>
      <div class="modal-actions" style="justify-content:flex-start;margin-bottom:10px">
        <button type="button" class="btn" id="btn-logout">로그아웃</button>
      </div>`
          : `<div class="row-2">
        <label class="field">아이디
          <input id="loginId" value="${esc(st.loginId || st.tenantId)}" placeholder="아이디" autocomplete="username" />
        </label>
        <label class="field">비밀번호
          <input id="loginPassword" type="password" value="" placeholder="비밀번호" autocomplete="current-password" />
        </label>
      </div>
      <p class="text-xs text-mute mb-2">새 설치에서도 아이디·비밀번호만 넣으면 됩니다. 연결 키는 서버가 앱에 넘깁니다.</p>
      <div class="modal-actions" style="justify-content:flex-start;margin-bottom:10px">
        <button type="button" class="btn primary" id="btn-login">로그인</button>
      </div>`
      }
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
          : `<p class="text-xs text-mute mb-2">외부 Relay 호스트: <b class="text-white">${esc(snap!.urls.advertiseHost)}</b></p>`
      }
      <p class="text-xs text-mute mb-2">진단용 LAN ${esc(net.lanIp || '—')} · Tailscale ${esc(net.tailscaleIp || '—')} (QR·연결에 쓰지 않음)</p>

      <p class="sub" style="margin-top:8px">출력 방향 (전체 시작 전에 고름)</p>
      <div class="bc-seg mb-3" id="orient-modal">
        <button type="button" data-lock="landscape" class="${st.outputLock !== 'portrait' ? 'active' : ''}">가로 고정</button>
        <button type="button" data-lock="portrait" class="${st.outputLock === 'portrait' ? 'active' : ''}">세로 고정</button>
      </div>

      <p class="sub">스마트인터컴 — 이름·전화번호·비밀번호로 로그인한 뒤 초대 비밀번호로 입장합니다</p>
      <label class="field" style="flex-direction:row;align-items:center;gap:8px">
        <input id="intercomEnabled" type="checkbox" ${st.intercomEnabled ? 'checked' : ''} />
        켜기 — 영상팀 메시지를 화면에 띄움
      </label>
      <div class="row-2">
        <label class="field">이름
          <input id="intercomNickname" value="${esc(st.intercomNickname)}" placeholder="필수" autocomplete="off" />
        </label>
        <label class="field">전화번호
          <input id="intercomPhone" value="${esc(st.intercomPhone)}" placeholder="숫자 10~11자리" autocomplete="off" />
        </label>
      </div>
      <div class="row-2">
        <label class="field">비밀번호
          <input id="intercomPassword" type="password" value="${esc(st.intercomPassword)}" placeholder="4자 이상" autocomplete="off" />
        </label>
        <label class="field">초대 비밀번호
          <input id="intercomInviteSecret" type="password" value="${esc(st.intercomInviteSecret)}" placeholder="4자 이상" autocomplete="off" />
        </label>
      </div>
      <label class="field">소속 (선택)
        <select id="intercomAffiliation">
          ${INTERCOM_AFFILIATIONS.map(
            (o) =>
              `<option value="${o.id}" ${st.intercomAffiliation === o.id ? 'selected' : ''}>${esc(o.label)}</option>`,
          ).join('')}
        </select>
      </label>
      <p class="text-xs text-mute mb-2">같은 비밀번호의 방이 여러 개면 전체 시작 후 목록에서 고릅니다. 서버 주소는 secrets/intercom.json 에만 둡니다.</p>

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
      <div class="help-body"><strong>제품 방향</strong>
${LAN_UNSUPPORTED_KO}

<strong>외부 Relay (기본)</strong>
아이폰 등 Cam이 LTE·5G·외부망에서 Oracle(또는 전용) 공개 호스트로 송출 → Bridge가 NDI.
서버 설정에서 아이디·비밀번호로 로그인. 연결 키는 앱·서버가 관리. QR에는 공개 Relay 호스트만 들어갑니다.

<strong>카메라 추가</strong>
이름 + NDI 출력명만 입력하면 즉시 생성. 기기 프리셋은 카드「설정」고급에서.

<strong>QR</strong>
카드의 QR → Cam Sender 스캔(셀룰러). 사설 LAN(192.168/172.x) QR은 만들지 않습니다.

<strong>NDI ON/OFF</strong>
카드 하단 토글. OFF면 해당 채널 송출·디코드 중지.

<strong>지연 버퍼</strong>
헤더 120/250/500/1000ms. 기본 250ms. 끊기면 500~1000으로 올리세요. 헤더에 대략 지연이 보입니다.

<strong>출력 방향</strong>
가로 고정 또는 세로 고정. 전체 시작 전에 고르세요. Cam은 기기 회전에 맞춰 영상을 돌립니다.

<strong>스마트인터컴</strong>
서버 설정에서 켜고 이름·전화번호·비밀번호와 초대 비밀번호를 넣은 뒤 전체 시작. 소속은 선택. 같은 비밀번호 방이 여러 개면 목록에서 고릅니다. 메시지가 화면 위에 뜹니다.</div>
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
  if (!conn || !snap) return '';
  const credsOk = relayCredentialsReady(snap.settings);
  const advertise = snap.urls.advertiseHost;
  return `
  <div class="modal-backdrop" data-close-modal>
    <div class="modal" role="dialog" aria-label="QR 연결">
      <h2>QR 연결</h2>
      <p class="sub">${esc(conn.label)} · ${esc(conn.ndiName)} · ${esc(qrModeLabel || '외부 Relay')}</p>
      ${
        !credsOk
          ? `<div class="banner" style="margin-bottom:10px">서버 설정에서 아이디·비밀번호로 로그인하세요. 사설 LAN QR은 만들지 않습니다.</div>`
          : ''
      }
      <div class="banner" style="margin-bottom:10px">${esc(LAN_UNSUPPORTED_KO)}</div>
      ${
        conn.deviceType !== 'iphone' &&
        conn.deviceType !== 'galaxy' &&
        conn.deviceType !== 'android-phone'
          ? `<div class="banner" style="margin-bottom:10px">Cam Sender는 <b>iPhone/Galaxy</b> 카드 QR을 스캔하세요. 이 QR은 ${esc(conn.label)} 장비용입니다.</div>`
          : ''
      }
      <p class="text-xs text-mute mb-2">외부 Relay 호스트: <b class="text-white">${esc(advertise)}</b></p>
      <div class="qr-box">
        ${
          credsOk && qrDataUrl
            ? `<img src="${qrDataUrl}" alt="연결 QR" />`
            : `<span class="text-mute text-xs">${credsOk ? '생성 중…' : '로그인 후 QR 표시'}</span>`
        }
      </div>
      ${
        qrPublishUrl
          ? `<p class="text-xs font-mono text-mute break-all mb-2">${esc(qrPublishUrl)}</p>`
          : `<p class="text-xs text-mute mb-2">유효한 게시 URL이 없습니다. 서버 설정에서 아이디·비밀번호로 로그인하세요.</p>`
      }
      ${qrNote ? `<p class="text-xs text-mute mb-2">${esc(qrNote)}</p>` : ''}
      <div class="modal-actions" style="justify-content:space-between">
        <button type="button" class="btn" id="btn-copy-url">주소 복사</button>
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
    if (!snap!.settings.running && snap!.settings.intercomEnabled) {
      if (
        !canJoinIntercom({
          nickname: snap!.settings.intercomNickname,
          phone: snap!.settings.intercomPhone,
          password: snap!.settings.intercomPassword,
          inviteSecret: snap!.settings.intercomInviteSecret,
        })
      ) {
        modal = 'server';
        flash('인터컴을 켜려면 이름·전화번호·비밀번호와 초대 비밀번호를 넣고 시작하세요');
        render();
        return;
      }
    }
    snap = snap!.settings.running ? await window.lteBridge.stop() : await window.lteBridge.start();
    render();
  });

  document.querySelectorAll('[data-top]').forEach((el) => {
    el.addEventListener('click', async () => {
      const top = (el as HTMLElement).dataset.top as 'direct' | 'relay';
      if (top === 'direct') {
        // LAN Direct 차단 — 경고만 표시
        snap = await window.lteBridge.updateSettings({ mode: 'direct' });
        flash(LAN_UNSUPPORTED_KO);
        render();
        return;
      }
      const mode: BridgeMode = 'relay-default';
      snap = await window.lteBridge.updateSettings({ mode });
      snap = await window.lteBridge.refreshNetwork();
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

  document.querySelectorAll('[data-lock]').forEach((el) => {
    el.addEventListener('click', async () => {
      const outputLock = ((el as HTMLElement).dataset.lock || 'landscape') as OutputLock;
      snap = await window.lteBridge.updateSettings({ outputLock });
      render();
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
  document.querySelectorAll('button[data-intercom-room]').forEach((el) => {
    el.addEventListener('click', async () => {
      const roomId = (el as HTMLElement).dataset.intercomRoom || '';
      if (!roomId) return;
      snap = await window.lteBridge.selectIntercomRoom(roomId);
      render();
    });
  });

  document.querySelectorAll('[data-qr]').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.qr!;
      const conn = findConn(id);
      if (!conn) return;
      // 외부 Relay 호스트·토큰 반영을 위해 갱신
      snap = await window.lteBridge.refreshNetwork();
      snap = await window.lteBridge.selectConnection(id);
      modalConnId = id;
      modal = 'qr';
      await buildQrFor(conn);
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

  document.getElementById('btn-login')?.addEventListener('click', async () => {
    const idEl = document.getElementById('loginId') as HTMLInputElement | null;
    const pwEl = document.getElementById('loginPassword') as HTMLInputElement | null;
    const id = (idEl?.value || '').trim();
    const password = pwEl?.value || '';
    if (!id || !password) {
      flash('아이디와 비밀번호를 입력하세요');
      return;
    }
    snap = await window.lteBridge.login(id, password);
    if (pwEl) pwEl.value = '';
    if (relayCredentialsReady(snap.settings)) flash('로그인됨');
    else flash(snap.authBanner || '로그인 실패');
    render();
  });
  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    snap = await window.lteBridge.logout();
    flash('로그아웃됨');
    render();
  });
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
  const intercomEnabled = document.getElementById('intercomEnabled') as HTMLInputElement | null;
  intercomEnabled?.addEventListener('change', () =>
    void saveField({ intercomEnabled: intercomEnabled.checked }),
  );
  const intercomNickname = document.getElementById('intercomNickname') as HTMLInputElement | null;
  intercomNickname?.addEventListener('change', () =>
    void saveField({ intercomNickname: intercomNickname.value }),
  );
  const intercomPhone = document.getElementById('intercomPhone') as HTMLInputElement | null;
  intercomPhone?.addEventListener('change', () =>
    void saveField({ intercomPhone: intercomPhone.value }),
  );
  const intercomPassword = document.getElementById('intercomPassword') as HTMLInputElement | null;
  intercomPassword?.addEventListener('change', () =>
    void saveField({ intercomPassword: intercomPassword.value }),
  );
  const intercomInviteSecret = document.getElementById('intercomInviteSecret') as HTMLInputElement | null;
  intercomInviteSecret?.addEventListener('change', () =>
    void saveField({ intercomInviteSecret: intercomInviteSecret.value }),
  );
  const intercomAffiliation = document.getElementById('intercomAffiliation') as HTMLSelectElement | null;
  intercomAffiliation?.addEventListener('change', () =>
    void saveField({ intercomAffiliation: intercomAffiliation.value as IntercomAffiliation }),
  );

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
    const baseType = (snap!.settings.lastDeviceTypeId || 'iphone') as DeviceTypeId;
    const label = addDraft.label.trim() || 'CAM';
    const ndiName = addDraft.ndiName.trim() || `${label}-IN`;
    // path는 라벨 기반 자동 · 프리셋 프로토콜/해상도 유지
    const pathBase = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'cam';
    snap = await window.lteBridge.addConnection(baseType, {
      label,
      ndiName,
      path: pathBase,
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
    estimatedDelayMs: 530,
    intercomStatus: '',
    intercomMessage: null,
    intercomRoomChoices: [],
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
    refreshNetwork: async () => snapOf(),
    login: async (id, password) => {
      settings = {
        ...settings,
        loginId: id,
        tenantId: id,
        token: password ? 'mock-token' : '',
      };
      return push();
    },
    logout: async () => {
      settings = { ...settings, tenantId: '', token: '' };
      return push();
    },
    selectIntercomRoom: async (_roomId: string) => snapOf(),
    onUpdate: (cb) => {
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    onPreview: () => () => undefined,
    copyText: async () => undefined,
  };
}

/** 연속 프리뷰: rAF로 프레임 병합 후 img.src만 교체 */
const pendingPreview = new Map<string, string>();
/** 스냅샷에 JPEG를 안 실으므로 full render()용 최신 프레임 캐시 */
const latestPreviewJpeg = new Map<string, string>();
let previewRaf = 0;

function queuePreviewFrame(id: string, jpeg: string): void {
  pendingPreview.set(id, jpeg);
  if (previewRaf) return;
  previewRaf = requestAnimationFrame(() => {
    previewRaf = 0;
    for (const [cid, data] of pendingPreview) {
      applyPreviewFrame(cid, data);
    }
    pendingPreview.clear();
  });
}

function applyPreviewFrame(id: string, jpeg: string): void {
  latestPreviewJpeg.set(id, jpeg);
  const box = document.querySelector(
    `article.cam-card[data-cam="${CSS.escape(id)}"] [data-preview-box]`,
  ) as HTMLElement | null;
  if (!box) return;
  box.classList.add('has-frame', 'live');
  let img = box.querySelector(
    `img.preview-frame[data-preview="${CSS.escape(id)}"]`,
  ) as HTMLImageElement | null;
  if (!img) {
    box.innerHTML = `<img class="preview-frame" data-preview="${esc(id)}" alt="" />`;
    img = box.querySelector('img.preview-frame') as HTMLImageElement | null;
  }
  if (!img) return;
  img.src = jpeg;
}

async function boot(): Promise<void> {
  await ensureBridge();
  snap = await window.lteBridge.getState();
  qrHostChoice = 'custom';
  const last = snap.settings.lastDeviceTypeId;
  if (last) {
    cardPresetDevice = last;
    cardPresetCompany = companyIdForDevice(last);
  }
  if (!relayCredentialsReady(snap.settings)) modal = 'server';
  render();
  window.lteBridge.onUpdate((s) => {
    const prev = snap;
    snap = s;
    // JPEG·메트릭·latency 단독 변경은 DOM soft-patch — 카드 리마운트 금지
    if (prev && softPatchSnapshot(prev, s)) return;
    render();
  });
  window.lteBridge.onPreview((id, jpeg) => {
    queuePreviewFrame(id, jpeg);
  });
}

/** settings/network/채널 골격이 같고 표시만 바뀌면 soft-patch 후 true */
function softPatchSnapshot(a: BridgeSnapshot, b: BridgeSnapshot): boolean {
  if (a.authBanner !== b.authBanner || a.localRelayRunning !== b.localRelayRunning) return false;
  if (a.intercomStatus !== b.intercomStatus) return false;
  if (JSON.stringify(a.intercomMessage) !== JSON.stringify(b.intercomMessage)) return false;
  if (JSON.stringify(a.intercomRoomChoices) !== JSON.stringify(b.intercomRoomChoices)) return false;
  if (a.settings.outputLock !== b.settings.outputLock) return false;
  if (a.settings.intercomEnabled !== b.settings.intercomEnabled) return false;
  if (JSON.stringify(a.network) !== JSON.stringify(b.network)) return false;

  const sa = a.settings;
  const sb = b.settings;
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
    if (x.path !== y.path) return false;
    if (Boolean(x.lastError) !== Boolean(y.lastError) || x.lastError !== y.lastError) {
      if (!hasSignal(y.led, y.stats.bitrateKbps) || !hasSignal(x.led, x.stats.bitrateKbps)) {
        return false;
      }
    }
  }

  if (sa.latencyMs !== sb.latencyMs) {
    document.querySelectorAll('#latency [data-lat]').forEach((el) => {
      const ms = Number((el as HTMLElement).dataset.lat);
      el.classList.toggle('active', ms === sb.latencyMs);
    });
    document.querySelectorAll('[data-m="lat"]').forEach((el) => {
      el.textContent = String(sb.latencyMs);
    });
    const delayEst = document.getElementById('delay-est');
    if (delayEst) delayEst.textContent = `약 ${b.estimatedDelayMs}ms`;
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
      // idle이면 캐시 프레임 제거 — 다음 render에서 「신호 대기」
      if (!liveUi && y.led === 'idle') {
        latestPreviewJpeg.delete(id);
      }
    }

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
    // JPEG는 bridge:preview → latestPreviewJpeg 만 갱신 (스냅샷에 없음)
  }
  return true;
}

void boot();
