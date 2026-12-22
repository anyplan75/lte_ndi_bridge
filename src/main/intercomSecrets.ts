import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { projectRoot } from './paths';

/**
 * 인터컴 시그널링 주소는 secrets/intercom.json 또는 환경변수에서만 읽음.
 * 비밀번호·URL을 소스에 적지 않습니다.
 */
export function loadIntercomSignalingUrl(): string {
  const fromEnv = (process.env.INTERCOM_SIGNALING_URL || '').trim().replace(/\/$/, '');
  if (fromEnv) return fromEnv;

  const candidates = [
    path.join(projectRoot(), 'secrets', 'intercom.json'),
    path.join(process.resourcesPath || '', 'secrets', 'intercom.json'),
  ];
  try {
    candidates.push(path.join(app.getPath('userData'), 'intercom.json'));
  } catch {
    /* app 준비 전 */
  }
  for (const file of candidates) {
    try {
      if (!file || !fs.existsSync(file)) continue;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { signalingUrl?: string };
      const url = (raw.signalingUrl || '').trim().replace(/\/$/, '');
      if (url) return url;
    } catch {
      /* 다음 후보 */
    }
  }
  return '';
}
