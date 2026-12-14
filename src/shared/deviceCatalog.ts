/**
 * 회사 → 제품 → 특성·브리지 기본값·하드웨어 세팅 안내 카탈로그.
 * 조사 출처: LiveU Solo Help (solohelp.liveu.tv), Teradek VidiU Go Reference Guide,
 * YoloLiv 공식 블로그(Custom RTMP / Platform), LTE-Cam-Sender QR Direct.
 * 초보용 한국어 안내. 폰 송출은 안정성 > 간편함 > 화질.
 */

export type CompanyId =
  | 'liveu'
  | 'teradek'
  | 'yololiv'
  | 'apple'
  | 'samsung'
  | 'android'
  | 'custom';

export type DeviceTypeId =
  | 'liveu'
  | 'liveu-plus'
  | 'vidiu-go'
  | 'yolobox-pro'
  | 'iphone'
  | 'galaxy'
  | 'android-phone'
  | 'custom';

export type StreamProtocol = 'srt' | 'rtmp';

export interface BridgeDefaults {
  protocol: StreamProtocol;
  path: string;
  ndiName: string;
  recommendedBitrateKbps: number;
  /** 예: 1280x720 */
  resolution: string;
  width: number;
  height: number;
  fps: number;
  latencyMs: number;
  /** RTMP 인증 방식 힌트 */
  rtmpAuth: 'none' | 'streamkey' | 'userpass';
  /** SRT 식별 필드 */
  srtIdField: 'streamid' | 'passphrase_optional' | 'none';
}

export interface DeviceCharacteristics {
  supportedProtocols: Array<'srt' | 'rtmp' | 'rtmps'>;
  maxVideoBitrateKbps: number;
  typicalResolutions: string[];
  typicalFps: number[];
  codecs: string[];
  bondingNoteKo: string;
  lanVsBondedKo: string;
  authFieldsKo: string[];
  caveatsKo: string[];
}

export interface SetupGuideStep {
  title: string;
  detail: string;
}

export interface SetupFieldMap {
  /** 기기 UI에 보이는 필드 이름 */
  deviceField: string;
  /** 브리지/QR에서 넣을 값 설명 */
  bridgeValue: string;
  tip?: string;
}

export interface UserFacingSetupGuide {
  summary: string;
  steps: SetupGuideStep[];
  fieldMap: SetupFieldMap[];
  tips: string[];
}

export interface DeviceProduct {
  id: DeviceTypeId;
  companyId: CompanyId;
  label: string;
  /** 목록용 짧은 설명 */
  blurbKo: string;
  characteristics: DeviceCharacteristics;
  bridgeDefaults: BridgeDefaults;
  userFacingSetupGuide: UserFacingSetupGuide;
  editable: boolean;
}

export interface DeviceCompany {
  id: CompanyId;
  label: string;
  blurbKo: string;
  productIds: DeviceTypeId[];
}

export const DEVICE_COMPANIES: readonly DeviceCompany[] = [
  {
    id: 'liveu',
    label: 'LiveU',
    blurbKo: 'Solo / Solo PRO 계열 · LRT 본딩 · 포털에서 목적지 설정',
    productIds: ['liveu', 'liveu-plus'],
  },
  {
    id: 'teradek',
    label: 'Teradek',
    blurbKo: 'VidiU Go · 본체/웹 UI에서 RTMP(S) 직접 입력',
    productIds: ['vidiu-go'],
  },
  {
    id: 'yololiv',
    label: 'YoloLiv',
    blurbKo: 'YoloBox Pro · Platform 탭 Custom RTMP(S)',
    productIds: ['yolobox-pro'],
  },
  {
    id: 'apple',
    label: 'Apple',
    blurbKo: 'iPhone · LTE-Cam-Sender 앱으로 QR Direct 송출',
    productIds: ['iphone'],
  },
  {
    id: 'samsung',
    label: 'Samsung',
    blurbKo: 'Galaxy · LTE-Cam-Sender 앱으로 QR Direct 송출',
    productIds: ['galaxy'],
  },
  {
    id: 'android',
    label: 'Android',
    blurbKo: '기타 안드로이드 폰 · LTE-Cam-Sender QR Direct',
    productIds: ['android-phone'],
  },
  {
    id: 'custom',
    label: '기타 / Custom',
    blurbKo: '목록에 없는 인코더 · SRT/RTMP 직접 지정',
    productIds: ['custom'],
  },
] as const;

export const DEVICE_PRODUCTS: readonly DeviceProduct[] = [
  {
    id: 'liveu',
    companyId: 'liveu',
    label: 'LiveU Solo (LU 계열)',
    blurbKo: '표준 Solo · RTMP Generic / SRT(클라우드) · 본딩 중심',
    editable: false,
    characteristics: {
      supportedProtocols: ['srt', 'rtmp', 'rtmps'],
      maxVideoBitrateKbps: 6000,
      typicalResolutions: ['1920x1080', '1280x720', '854x480'],
      typicalFps: [30, 60],
      codecs: ['H.264'],
      bondingNoteKo:
        'LRT(LiveU Reliable Transport)로 여러 회선(LTE·Wi‑Fi 등)을 묶어 LiveU 클라우드로 올린 뒤, 클라우드가 RTMP/SRT로 최종 목적지에 보냅니다.',
      lanVsBondedKo:
        '본딩(기본): 유닛→클라우드→목적지. RTMP Direct: 유닛이 한 회선으로 목적지에 직접 RTMP(본딩 없음). 브리지 Direct(같은 LAN)에는 RTMP Direct가 단순합니다. SRT 목적지는 LRT 구독·펌웨어 7.1+ 필요, 클라우드가 SRT Caller로 보냅니다.',
      authFieldsKo: [
        'Generic RTMP: Primary Ingress URL + Stream Name/Key (사용자/비번 없음)',
        'Generic with Authentication: URL + Stream Key + Username + Password',
        'SRT-OUT-Caller-Solo: Primary URL(srt://호스트:포트) + Stream ID + (선택) Passphrase + Latency',
      ],
      caveatsKo: [
        '목적지는 본체 메뉴가 아니라 solo.liveu.tv 포털에서 설정합니다.',
        '비디오 비트레이트 목표와 실제 총 비트레이트(리질리언시 최대 +25% 정도)가 다를 수 있습니다.',
        '네트워크가 버티지 못하면 목표가 6Mbps여도 자동으로 낮춥니다.',
        'SRT는 “유닛→클라우드→목적지”라서 셀룰러 본딩 품질은 LRT가 담당합니다.',
      ],
    },
    bridgeDefaults: {
      protocol: 'srt',
      path: 'liveu',
      ndiName: 'LIVEU-IN',
      recommendedBitrateKbps: 3500,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'streamkey',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        'LiveU Solo는 대부분 solo.liveu.tv 웹 포털에서 “목적지(Destination)”를 만듭니다. 이 브리지로 보낼 때는 포털에 Generic RTMP 또는 SRT Caller 목적지를 만들고, 브리지가 보여 주는 게시 URL·streamid를 그대로 넣습니다.',
      steps: [
        {
          title: '1. 브리지에서 LiveU 연결 추가·시작',
          detail:
            '회사 LiveU → 제품 Solo 선택 후 연결을 추가하고 브리지를 시작합니다. QR/게시 URL에 path `liveu`, NDI `LIVEU-IN`이 들어갑니다.',
        },
        {
          title: '2. solo.liveu.tv 로그인',
          detail:
            '브라우저에서 Solo 포털에 로그인한 뒤, 해당 유닛의 Destination에서 Select New Destination을 누릅니다.',
        },
        {
          title: '3a. LAN Direct · RTMP로 보낼 때 (추천·단순)',
          detail:
            'Streaming Destinations에서 Generic RTMP를 고릅니다. Primary Ingress URL에 브리지 RTMP 주소(예: rtmp://LAN_IP:1935/liveu)를 넣고, Stream Name/Key에는 경로 끝 이름이나 브리지가 안내한 키를 넣습니다. Secondary URL은 비웁니다. 사용자/비밀번호가 필요 없으면 Generic(인증 없음)을 씁니다. Relay 모드면 Generic with Authentication에 테넌트·토큰을 넣습니다.',
        },
        {
          title: '3b. SRT 목적지로 보낼 때 (LRT 구독·펌웨어 7.1+)',
          detail:
            '목적지 유형 SRT-OUT-Caller-Solo를 선택합니다. Primary URL: srt://브리지공인IP또는호스트:8890 . Stream ID: 브리지 QR의 streamid(Direct 예: publish:liveu / Relay 예: publish:live/테넌트/liveu:테넌트:토큰). Latency 500ms(기본). Passphrase는 브리지가 요구하지 않으면 비웁니다. Solo PRO 존(SRT 활성)이 필요할 수 있습니다.',
        },
        {
          title: '4. 프로필·비트레이트',
          detail:
            '목적지 Advanced Profile에서 비디오 비트레이트를 조절합니다. 현장 LTE면 2500~3500kbps·720p30부터. 포털 기본은 플랫폼별이며, Generic에서 최대 약 6Mbps(High Bitrate 720p 프로필은 최대 8Mbps 평가 기능).',
        },
        {
          title: '5. Go Live',
          detail:
            '유닛 전원을 켜 목적지가 동기화되면 포털 또는 본체에서 Go Live. 브리지 채널 LED가 송출 중인지, OBS/vMix NDI에 LIVEU-IN이 보이는지 확인합니다.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Primary Ingress URL (RTMP)',
          bridgeValue: 'rtmp://<브리지호스트>:1935/<path>  (Direct path=liveu)',
          tip: 'URL과 Stream Key를 섞어 넣지 마세요.',
        },
        {
          deviceField: 'Stream Name / Stream Key',
          bridgeValue: 'Direct: liveu 또는 브리지 안내 키 / Relay: 테넌트 경로에 맞는 키',
        },
        {
          deviceField: 'SRT Primary URL',
          bridgeValue: 'srt://<호스트>:8890',
          tip: '포트는 브리지 SRT(기본 8890).',
        },
        {
          deviceField: 'Stream ID',
          bridgeValue: 'QR의 streamid 전체',
          tip: '대소문자·콜론 포함 그대로 복사.',
        },
        {
          deviceField: 'Latency',
          bridgeValue: '500 ms (브리지 지연 프리셋과 맞춤)',
        },
      ],
      tips: [
        '목적지 설정은 현장 나가기 전에 포털에서 끝내 두세요.',
        'RTMP Direct는 본딩이 빠지므로 회선이 하나일 때만.',
        '총 송신량은 비디오 목표보다 리질리언시만큼 더 나갈 수 있습니다(~25%).',
        'Cam Sender로 같은 프로필을 쓸 때는 QR 스캔만 하면 path/프로토콜이 맞습니다.',
      ],
    },
  },
  {
    id: 'liveu-plus',
    companyId: 'liveu',
    label: 'LiveU Plus / Solo PRO',
    blurbKo: '고비트레이트·HEVC(PRO)·SRT 존 · Plus급 기본 프리셋',
    editable: false,
    characteristics: {
      supportedProtocols: ['srt', 'rtmp', 'rtmps'],
      maxVideoBitrateKbps: 8000,
      typicalResolutions: ['1920x1080', '1280x720', '3840x2160'],
      typicalFps: [30, 60],
      codecs: ['H.264', 'HEVC(Solo PRO SRT)'],
      bondingNoteKo:
        'Solo와 동일하게 LRT 본딩 → LiveU 클라우드. Solo PRO는 SRT 전용 존·HEVC 선택, 고해상도 프로필을 쓸 수 있습니다.',
      lanVsBondedKo:
        '본딩+클라우드 SRT/RTMP가 기본. 고화질(1080p~)은 업링크·구독 존을 확인하세요. 브리지 LAN Direct는 RTMP Generic 또는 클라우드 SRT Caller로 공인 IP/포트포워드가 필요합니다.',
      authFieldsKo: [
        'Generic RTMP / Authentication — Solo와 동일 필드',
        'SRT-OUT-Caller-Solo: URL, Stream ID, Passphrase, Latency, Codec(H.264|HEVC)',
      ],
      caveatsKo: [
        '“LiveU Plus”는 이 앱의 고사양 LiveU 프리셋 이름입니다. 실제 모델명(Solo PRO 등)과 UI 문구가 다를 수 있습니다.',
        'SRT는 Solo PRO 존이 유닛에 열려 있어야 합니다.',
        '4K를 보내도 수신 플랫폼이 1080p로 받을 수 있으니 목적지·브리지 쪽 해상도를 맞추세요.',
        '브리지 NDI 기본명은 LIVEU-PLUS-IN 으로 Solo와 구분합니다.',
      ],
    },
    bridgeDefaults: {
      protocol: 'srt',
      path: 'liveu-plus',
      ndiName: 'LIVEU-PLUS-IN',
      recommendedBitrateKbps: 5500,
      resolution: '1920x1080',
      width: 1920,
      height: 1080,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'streamkey',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        'Solo PRO/고사양 LiveU는 Solo와 같은 포털 흐름이지만, SRT 존·HEVC·높은 비트레이트 프로필을 쓸 수 있습니다. 브리지에서는 path `liveu-plus`, NDI `LIVEU-PLUS-IN`으로 Solo와 채널을 나눕니다.',
      steps: [
        {
          title: '1. 브리지에서 LiveU Plus 연결',
          detail:
            '회사 LiveU → LiveU Plus / Solo PRO 선택 후 추가·시작. 게시 URL path가 liveu-plus 인지 확인합니다.',
        },
        {
          title: '2. 포털 목적지',
          detail:
            'solo.liveu.tv → New Destination. RTMP면 Generic RTMP에 rtmp://호스트:1935/liveu-plus . SRT면 SRT-OUT-Caller-Solo에 srt://호스트:8890 , Stream ID는 QR streamid.',
        },
        {
          title: '3. 코덱·프로필',
          detail:
            'SRT에서 Solo PRO만 Codec을 H.264(기본) 또는 HEVC로 고를 수 있습니다. 브리지·NDI 쪽은 H.264 호환이 안전합니다. Advanced Profile 비트레이트는 4500~6000kbps·1080p30부터 올립니다.',
        },
        {
          title: '4. 존·Go Live',
          detail:
            'SRT 사용 시 Solo PRO 존이 유닛에 할당돼 있는지 확인한 뒤 Go Live. 브리지에서 LIVEU-PLUS-IN NDI를 선택합니다.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Primary Ingress URL',
          bridgeValue: 'rtmp://<호스트>:1935/liveu-plus',
        },
        {
          deviceField: 'SRT Primary URL / Stream ID',
          bridgeValue: 'srt://<호스트>:8890 / QR streamid(publish:liveu-plus…)',
        },
        {
          deviceField: 'Codec (PRO)',
          bridgeValue: '가능하면 H.264 (브리지 호환)',
        },
      ],
      tips: [
        'Solo와 동시에 쓸 때는 path·NDI 이름이 겹치지 않게 Plus 프리셋을 유지하세요.',
        '고비트레이트는 셀룰러 비용·발열·끊김에 바로 영향 갑니다. 안정이 우선이면 3500kbps·720p로 내리세요.',
      ],
    },
  },
  {
    id: 'vidiu-go',
    companyId: 'teradek',
    label: 'VidiU Go',
    blurbKo: '본체·웹 UI RTMP/RTMPS · Core 본딩 옵션 · 네이티브 SRT 송출 없음',
    editable: false,
    characteristics: {
      supportedProtocols: ['rtmp', 'rtmps'],
      maxVideoBitrateKbps: 12000,
      typicalResolutions: ['1920x1080', '1280x720', '960x540', '480x270'],
      typicalFps: [30, 60, 24],
      codecs: ['H.264', 'HEVC(Core 경로 시)'],
      bondingNoteKo:
        '직접 RTMP는 단일 회선. 셀룰러 본딩·SRT 재송출은 Teradek Core 클라우드를 거칠 때 가능합니다. 박스 자체에 SRT 목적지 메뉴는 없습니다.',
      lanVsBondedKo:
        'LAN/단일 WAN: Broadcast → RTMP/RTMPS(또는 Manual)에 서버 URL·스트림 키. Core: 유닛→Core 본딩 후 Core가 RTMP/SRT로 목적지. 이 브리지 Direct에는 본체 RTMP가 맞습니다.',
      authFieldsKo: [
        'RTMP/RTMPS Server URL',
        'Stream (Stream Name/Key)',
        '플랫폼 연동 시 계정 로그인(YouTube 등) — 커스텀 RTMP는 보통 키만',
      ],
      caveatsKo: [
        '네이티브 SRT 송출 없음. SRT가 필요하면 Core 또는 다른 인코더.',
        'Core 사용 후 HEVC로 바뀌어 있으면 직접 RTMP 전에 H.264로 되돌리세요.',
        'Quality 프리셋 “HD”는 Go에서 720p 5Mbps입니다. 1080p는 Custom으로 설정.',
        '업로드의 약 70% 이하로 비트레이트를 잡는 것이 Teradek 권장입니다.',
      ],
    },
    bridgeDefaults: {
      protocol: 'rtmp',
      path: 'vidiu',
      ndiName: 'VIDIU-IN',
      recommendedBitrateKbps: 3500,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'streamkey',
      srtIdField: 'none',
    },
    userFacingSetupGuide: {
      summary:
        'VidiU Go는 전면 패널·VidiU 앱·웹 UI(전면 Info의 IP)에서 Broadcast 플랫폼을 RTMP/RTMPS(구 Manual)로 두고, 브리지 RTMP URL과 스트림 키를 넣습니다.',
      steps: [
        {
          title: '1. 브리지에 VidiU Go 연결',
          detail:
            '회사 Teradek → VidiU Go 추가·시작. 게시 URL 예: rtmp://LAN_IP:1935/vidiu . NDI 이름 VIDIU-IN.',
        },
        {
          title: '2. 웹 UI 또는 앱 열기',
          detail:
            '본체를 같은 네트워크에 두고, 전면 Info에 나온 IP를 브라우저에 입력합니다. (앱: Streaming / Configure Destination)',
        },
        {
          title: '3. Broadcast → Platform',
          detail:
            'Settings > Broadcast > Platform (또는 Broadcast 탭). RTMP/RTMPS를 선택합니다. 구 펌웨어는 Manual과 동일합니다.',
        },
        {
          title: '4. URL·Stream 입력',
          detail:
            'RTMP/RTMPS Server URL: rtmp://브리지호스트:1935/vidiu (Relay면 테넌트 경로·?user&pass 포함 URL). Stream 필드: 브리지가 안내한 스트림 키/경로. Apply.',
        },
        {
          title: '5. Quality',
          detail:
            'Settings > Broadcast > Quality. 현장 기본: HD(720p·5Mbps) 또는 Custom으로 1280×720 · 30fps · 3500kbps. 1080p가 필요하면 Custom · 1920×1080 · 비트레이트는 업로드의 70% 이하. Adaptive Bitrate로 대역폭 측정 가능. 코덱은 H.264.',
        },
        {
          title: '6. Broadcast 시작',
          detail:
            '홈에서 Broadcast. 브리지 채널이 송출 중·OBS NDI VIDIU-IN 확인.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'RTMP/RTMPS Server URL',
          bridgeValue: 'rtmp://<호스트>:1935/vidiu',
          tip: 'RTMPS를 쓰려면 rtmps://… (서버가 TLS 지원할 때). MediaMTX Direct는 보통 rtmp://.',
        },
        {
          deviceField: 'Stream / Stream Key',
          bridgeValue: 'path 또는 Relay 스트림 키',
        },
        {
          deviceField: 'Video Quality',
          bridgeValue: 'HD 또는 Custom 1280x720 @ 3500kbps',
        },
        {
          deviceField: 'Frame Rate',
          bridgeValue: 'Full(24/30) 권장',
        },
      ],
      tips: [
        'Best=1080p 12Mbps 등 프리셋 표: Best 12M 1080p, HD+ 8M 720p, HD 5M 720p, High 3M 540p, Medium 1.5M, Low 800k, Mobile 500k.',
        'YouTube 등 내장 플랫폼 대신 반드시 Manual/RTMP로 브리지를 지정하세요.',
        'Core로 본딩할 때는 Core 대시보드에 RTMP 목적지를 만들고 브리지 URL을 넣습니다.',
      ],
    },
  },
  {
    id: 'yolobox-pro',
    companyId: 'yololiv',
    label: 'YoloBox Pro',
    blurbKo: '올인원 스위처 · Platform에서 Custom RTMP(S) · SRT는 주로 입력',
    editable: false,
    characteristics: {
      supportedProtocols: ['rtmp', 'rtmps'],
      maxVideoBitrateKbps: 8000,
      typicalResolutions: ['1920x1080', '1280x720'],
      typicalFps: [30, 60],
      codecs: ['H.264', 'H.265'],
      bondingNoteKo:
        'YoloLiv 네트워크 본딩은 별도 구독·옵션인 경우가 많습니다. 기본은 Wi‑Fi/이더넷/USB 모뎀 등 단일·수동 회선에 RTMP(S) 송출입니다.',
      lanVsBondedKo:
        '확인된 외부 송출은 Custom RTMP(S). 펌웨어 v5.7.0대에서 SRT·RTMP를 비디오 소스(입력)로 추가한 기록이 있으나, Pro의 SRT 출력 목적지 필드는 공식 문서상 불명확합니다. 브리지에는 RTMP로 보내는 것이 안전합니다.',
      authFieldsKo: [
        'Server URL (RTMP URL)',
        'Stream Key',
        '일부 흐름은 기기에서 “링크 보내기” 후 이메일/YoloCast 웹에서 입력',
      ],
      caveatsKo: [
        '펌웨어에 따라 기기에서 직접 입력 또는 이메일 링크·YoloCast Destinations로 추가합니다.',
        '브리지 송출 시 코덱은 H.264를 권장(H.265는 수신측 호환 이슈).',
        'SRT 출력 메뉴가 보여도 Caller/Listener·Stream ID를 실기 검증하기 전에는 행사에 쓰지 마세요.',
        '최대 약 8000kbps·60fps(YoloCast 이벤트 기준 펌웨어 기록).',
      ],
    },
    bridgeDefaults: {
      protocol: 'rtmp',
      path: 'yolobox',
      ndiName: 'YOLOBOX-IN',
      recommendedBitrateKbps: 4000,
      resolution: '1920x1080',
      width: 1920,
      height: 1080,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'streamkey',
      srtIdField: 'none',
    },
    userFacingSetupGuide: {
      summary:
        'YoloBox Pro 라이브 이벤트 → Platform 탭에서 RTMP(S) 목적지를 추가하고, 브리지 RTMP URL·스트림 키를 넣습니다. 최신 펌웨어는 기기에서 직접 입력, 구버전은 “Send the Link” 이메일/YoloCast를 씁니다.',
      steps: [
        {
          title: '1. 브리지에 YoloBox Pro 연결',
          detail:
            '회사 YoloLiv → YoloBox Pro 추가·시작. URL 예: rtmp://LAN_IP:1935/yolobox . NDI YOLOBOX-IN.',
        },
        {
          title: '2. 라이브 이벤트 생성',
          detail: 'YoloBox에서 새 라이브 이벤트를 만들고 Platform 탭으로 이동합니다.',
        },
        {
          title: '3. RTMP(S) 추가',
          detail:
            'Platform에서 + → RTMP(S) (또는 Custom RTMP). “직접 입력(Fill in manually)”이 있으면 Server URL·Stream Key를 바로 넣습니다. 없으면 Send the Link → 이메일 또는 YoloCast Destinations에서 동일 필드를 저장합니다.',
        },
        {
          title: '4. 값 입력',
          detail:
            'Server URL: rtmp://브리지호스트:1935/yolobox (Relay는 테넌트 경로·인증 쿼리 포함). Stream Key: 브리지 안내 키. 이름 예: NDI-Bridge. 인증 필드가 있으면 Relay 테넌트/토큰, Direct는 보통 건너뜁니다.',
        },
        {
          title: '5. 인코딩',
          detail:
            '스트림 인코딩에서 H.264, 해상도 1080p 또는 720p, FPS 30, 비트레이트 4000kbps 전후(LTE면 2500부터). Ready가 되면 목적지 스위치를 켠 뒤 Go Live.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Server URL / RTMP URL',
          bridgeValue: 'rtmp://<호스트>:1935/yolobox',
        },
        {
          deviceField: 'Stream Key',
          bridgeValue: '브리지 path 또는 Relay 키',
          tip: 'URL과 Key를 바꿔 넣으면 실패합니다.',
        },
        {
          deviceField: 'Codec',
          bridgeValue: 'H.264',
        },
      ],
      tips: [
        '이메일이 안 오면 스팸함·다른 브라우저로 링크를 열어 보세요.',
        'YoloCast 웹 Destinations에 추가하면 박스로 동기화됩니다.',
        '본딩 옵션을 켠 뒤에는 최종 RTMP 목적지까지 한 번 더 실기하세요.',
      ],
    },
  },
  {
    id: 'iphone',
    companyId: 'apple',
    label: 'iPhone (LTE-Cam-Sender)',
    blurbKo: '아이폰 · Cam Sender QR Direct · 안정성 우선 720p',
    editable: false,
    characteristics: {
      supportedProtocols: ['rtmp', 'srt'],
      maxVideoBitrateKbps: 6000,
      typicalResolutions: ['1280x720', '960x540', '640x360', '1920x1080'],
      typicalFps: [30, 24],
      codecs: ['H.264 (Cam Sender)'],
      bondingNoteKo:
        '하드웨어 본딩 없음. Wi‑Fi와 셀룰러(LTE/5G) 중 하나가 기본 경로입니다. 아웃도어에서는 안정 회선 우선.',
      lanVsBondedKo:
        'Direct(권장): 브리지와 같은 LAN/Tailscale에서 QR 스캔 → RTMP. Relay: 공개 호스트+테넌트(고급).',
      authFieldsKo: [
        'Cam Sender: QR에 호스트·포트·path·프로토콜 포함 (수동 입력 최소화)',
        'Direct RTMP: 보통 Stream Key/비밀번호 없음',
      ],
      caveatsKo: [
        '카메라·마이크 권한을 허용해야 송출됩니다.',
        '백그라운드로 보내면 iOS가 송출을 끊을 수 있습니다. 송출 중에는 앱을 앞에 두세요.',
        '저화질 프리셋(540p/360p)은 Cam Sender에서 선택 가능합니다(안정성 1순위).',
      ],
    },
    bridgeDefaults: {
      protocol: 'rtmp',
      path: 'iphone',
      ndiName: 'IPHONE-IN',
      recommendedBitrateKbps: 1800,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'none',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        '브리지에서 Direct를 켠 뒤 QR을 띄우고, 아이폰 LTE-Cam-Sender로 스캔하면 바로 송출합니다. 기본은 안정성 우선 720p·약 1.8Mbps입니다.',
      steps: [
        {
          title: '1. 브리지에 iPhone 연결 추가',
          detail:
            '회사 Apple → 제품 iPhone (LTE-Cam-Sender) 추가 후 Direct 모드로 시작합니다. path `iphone`, NDI `IPHONE-IN`.',
        },
        {
          title: '2. QR 표시',
          detail: '브리지 화면의 Direct QR을 크게 띄웁니다. 폰과 PC가 같은 Wi‑Fi 또는 Tailscale인지 확인합니다.',
        },
        {
          title: '3. Cam Sender에서 스캔',
          detail:
            'LTE-Cam-Sender 실행 → QR 스캔 → 카메라/마이크 허용 → 송출 시작. 저장 기기 목록에 남아 나중에 다시 고를 수 있습니다.',
        },
        {
          title: '4. NDI 확인',
          detail: 'OBS/vMix에서 `IPHONE-IN` 소스가 보이는지 확인합니다. 끊기면 Cam Sender에서 더 낮은 화질 프리셋을 고르세요.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Cam Sender QR',
          bridgeValue: 'Direct QR (host·1935·path iphone·rtmp)',
          tip: 'QR만 스캔하면 됩니다. 수동 URL 입력은 고급.',
        },
        {
          deviceField: '해상도 / 비트레이트',
          bridgeValue: '기본 1280x720 · 1800kbps (앱에서 저화질 선택 가능)',
        },
        {
          deviceField: 'NDI 이름',
          bridgeValue: 'IPHONE-IN',
        },
      ],
      tips: [
        '현장 LTE가 불안정하면 540p/360p·낮은 비트레이트로 먼저 붙입니다.',
        '기억된 장비 리스트에서 재연결하면 QR 없이도 같은 브리지로 돌아갈 수 있습니다.',
        '저전력 모드·화면 잠금은 송출을 끊을 수 있습니다.',
      ],
    },
  },
  {
    id: 'galaxy',
    companyId: 'samsung',
    label: 'Galaxy (LTE-Cam-Sender)',
    blurbKo: '갤럭시 · Cam Sender QR Direct · 안정성 우선 720p',
    editable: false,
    characteristics: {
      supportedProtocols: ['rtmp', 'srt'],
      maxVideoBitrateKbps: 6000,
      typicalResolutions: ['1280x720', '960x540', '640x360', '1920x1080'],
      typicalFps: [30, 24],
      codecs: ['H.264 (Cam Sender)'],
      bondingNoteKo:
        '하드웨어 본딩 없음. Wi‑Fi / LTE·5G 단일 경로. 갤럭시 배터리 최적화에 앱이 막히지 않게 예외를 허용하세요.',
      lanVsBondedKo:
        'Direct: 같은 LAN/Tailscale QR → RTMP. 핫스팟만 쓰는 경우 PC와 폰이 같은 핫스팟에 있어야 합니다.',
      authFieldsKo: [
        'Cam Sender QR에 Direct 연결 정보 포함',
        'Direct RTMP: 보통 추가 인증 없음',
      ],
      caveatsKo: [
        '설정 → 앱 → LTE-Cam-Sender → 배터리 사용량 제한 없음(또는 백그라운드 허용).',
        '카메라 권한·근처 기기/로컬 네트워크 권한이 막히면 QR 연결이 실패할 수 있습니다.',
        '저화질 프리셋은 Cam Sender에서 선택 가능(안정성 우선).',
      ],
    },
    bridgeDefaults: {
      protocol: 'rtmp',
      path: 'galaxy',
      ndiName: 'GALAXY-IN',
      recommendedBitrateKbps: 1800,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'none',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        '브리지 Direct QR을 갤럭시 LTE-Cam-Sender로 스캔합니다. 기본 720p·1.8Mbps로 붙이고, 끊기면 앱에서 저화질로 내립니다.',
      steps: [
        {
          title: '1. 브리지에 Galaxy 연결',
          detail: '회사 Samsung → Galaxy (LTE-Cam-Sender) 추가·Direct 시작. path `galaxy`, NDI `GALAXY-IN`.',
        },
        {
          title: '2. 배터리·권한',
          detail:
            'Cam Sender 설치 후 카메라·마이크·알림 허용. 배터리 최적화가 송출을 끊지 않게 예외로 둡니다.',
        },
        {
          title: '3. QR 스캔·송출',
          detail: '브리지 QR 스캔 → 송출 시작. 저장 목록에 장비가 남습니다.',
        },
        {
          title: '4. NDI 확인',
          detail: 'vMix/OBS에서 `GALAXY-IN` 확인. 불안정하면 Cam Sender 저화질 프리셋.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Cam Sender QR',
          bridgeValue: 'Direct QR (path galaxy · rtmp · 1935)',
        },
        {
          deviceField: '해상도 / 비트레이트',
          bridgeValue: '기본 1280x720 · 1800kbps',
        },
        {
          deviceField: 'NDI 이름',
          bridgeValue: 'GALAXY-IN',
        },
      ],
      tips: [
        '원 UI / 배터리 보호가 백그라운드 제한을 강하게 걸면 송출 중 화면을 켠 채로 두세요.',
        '같은 현장 Wi‑Fi가 혼잡하면 Tailscale Direct QR을 시도합니다.',
      ],
    },
  },
  {
    id: 'android-phone',
    companyId: 'android',
    label: 'Android 폰 (LTE-Cam-Sender)',
    blurbKo: '기타 안드로이드 · Cam Sender QR Direct · 안정성 우선',
    editable: false,
    characteristics: {
      supportedProtocols: ['rtmp', 'srt'],
      maxVideoBitrateKbps: 6000,
      typicalResolutions: ['1280x720', '960x540', '640x360', '1920x1080'],
      typicalFps: [30, 24],
      codecs: ['H.264 (Cam Sender)'],
      bondingNoteKo:
        '본딩 없음. 제조사별 배터리·데이터 절약이 송출을 끊을 수 있어, 가능하면 절전 예외를 켭니다.',
      lanVsBondedKo: 'Direct QR(RTMP) 권장. Relay는 고급·원격용.',
      authFieldsKo: ['Cam Sender QR', 'Direct: 보통 인증 없음'],
      caveatsKo: [
        'OEM마다 권한·배터리 메뉴 이름이 다릅니다. “제한 없음/백그라운드 실행 허용”을 찾으세요.',
        '저화질 프리셋을 Cam Sender에서 고를 수 있습니다.',
      ],
    },
    bridgeDefaults: {
      protocol: 'rtmp',
      path: 'android',
      ndiName: 'ANDROID-IN',
      recommendedBitrateKbps: 1500,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'none',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        '삼성·애플 목록에 없는 안드로이드 폰은 이 제품을 고릅니다. LTE-Cam-Sender QR Direct로 붙이며, 기본 비트레이트는 조금 더 낮게(1.5Mbps) 잡습니다.',
      steps: [
        {
          title: '1. Android 폰 연결 추가',
          detail: '회사 Android → Android 폰 (LTE-Cam-Sender). path `android`, NDI `ANDROID-IN`.',
        },
        {
          title: '2. APK/스토어에서 Cam Sender 설치',
          detail: '카메라·마이크·알림 권한 허용 후 브리지 Direct QR을 스캔합니다.',
        },
        {
          title: '3. 송출·NDI',
          detail: '송출 시작 → OBS/vMix `ANDROID-IN`. 끊기면 저화질 프리셋.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'Cam Sender QR',
          bridgeValue: 'Direct QR (path android)',
        },
        {
          deviceField: '해상도 / 비트레이트',
          bridgeValue: '기본 1280x720 · 1500kbps',
        },
        {
          deviceField: 'NDI 이름',
          bridgeValue: 'ANDROID-IN',
        },
      ],
      tips: [
        '기종별 절전 예외를 꼭 확인하세요.',
        '선호하는 기종이 갤럭시/아이폰이면 해당 회사 제품을 쓰는 편이 안내가 더 정확합니다.',
      ],
    },
  },
  {
    id: 'custom',
    companyId: 'custom',
    label: 'Custom',
    blurbKo: '미등록 장비 · 프로토콜·path·NDI를 직접 지정',
    editable: true,
    characteristics: {
      supportedProtocols: ['srt', 'rtmp', 'rtmps'],
      maxVideoBitrateKbps: 12000,
      typicalResolutions: ['1920x1080', '1280x720', '854x480'],
      typicalFps: [30, 60],
      codecs: ['H.264', '기타(장비 문서 확인)'],
      bondingNoteKo: '장비 제조사 문서의 본딩·단일 회선 안내를 따릅니다.',
      lanVsBondedKo:
        '브리지 Direct: 같은 LAN에서 MediaMTX 포트(SRT 8890 / RTMP 1935)로 게시. Relay: 공개 호스트 + 테넌트 인증.',
      authFieldsKo: [
        'RTMP: URL + Stream Key (+ 선택 user/pass)',
        'SRT: srt://호스트:포트 + streamid (+ 선택 passphrase)',
      ],
      caveatsKo: [
        'path·NDI 이름이 다른 연결과 겹치지 않게 하세요.',
        '방화벽에서 TCP 1935 / UDP 8890을 열어 두세요.',
      ],
    },
    bridgeDefaults: {
      protocol: 'srt',
      path: 'custom',
      ndiName: 'CUSTOM-IN',
      recommendedBitrateKbps: 2500,
      resolution: '1280x720',
      width: 1280,
      height: 720,
      fps: 30,
      latencyMs: 500,
      rtmpAuth: 'streamkey',
      srtIdField: 'streamid',
    },
    userFacingSetupGuide: {
      summary:
        '목록에 없는 인코더는 Custom으로 추가한 뒤, 장비가 요구하는 SRT 또는 RTMP 필드에 브리지 게시 URL을 맞춥니다.',
      steps: [
        {
          title: '1. Custom 연결 만들기',
          detail: '회사 기타/Custom → 프로토콜·path·NDI 이름을 정하고 추가합니다.',
        },
        {
          title: '2. 장비 매뉴얼의 커스텀 목적지',
          detail:
            'RTMP면 Server URL / Stream Key, SRT면 URL·Stream ID·Latency 칸에 브리지 값을 복사합니다.',
        },
        {
          title: '3. 송출·NDI 확인',
          detail: '브리지 시작 후 장비 Go Live → OBS/vMix에서 설정한 NDI 이름 확인.',
        },
      ],
      fieldMap: [
        {
          deviceField: 'RTMP URL / SRT URL',
          bridgeValue: '연결 카드의 게시 URL',
        },
        {
          deviceField: 'Stream Key / Stream ID',
          bridgeValue: 'path 또는 QR streamid',
        },
      ],
      tips: ['가능하면 제조사 공식 모델 프리셋이 추가될 때까지 Custom path를 짧게 유지하세요.'],
    },
  },
] as const;

export function getCompany(id: CompanyId | string | undefined): DeviceCompany {
  return DEVICE_COMPANIES.find((c) => c.id === id) ?? DEVICE_COMPANIES[DEVICE_COMPANIES.length - 1]!;
}

export function getProduct(id: DeviceTypeId | string | undefined): DeviceProduct {
  return DEVICE_PRODUCTS.find((p) => p.id === id) ?? DEVICE_PRODUCTS[DEVICE_PRODUCTS.length - 1]!;
}

export function productsForCompany(companyId: CompanyId | string | undefined): DeviceProduct[] {
  const co = getCompany(companyId);
  return co.productIds.map((pid) => getProduct(pid));
}

export function companyIdForDevice(deviceType: DeviceTypeId | string | undefined): CompanyId {
  return getProduct(deviceType).companyId;
}

/** 안내 문구를 UI용 긴 텍스트로 */
export function formatSetupGuide(product: DeviceProduct): string {
  const g = product.userFacingSetupGuide;
  const lines: string[] = [
    g.summary,
    '',
    ...g.steps.map((s) => `【${s.title}】\n${s.detail}`),
    '',
    '【필드 대응】',
    ...g.fieldMap.map(
      (f) => `· ${f.deviceField} → ${f.bridgeValue}${f.tip ? ` (${f.tip})` : ''}`,
    ),
    '',
    '【참고】',
    ...g.tips.map((t) => `· ${t}`),
    '',
    '【주의】',
    ...product.characteristics.caveatsKo.map((c) => `· ${c}`),
  ];
  return lines.join('\n');
}
