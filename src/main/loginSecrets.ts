import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_RELAY } from '../shared/types';
import { projectRoot } from './paths';

/**
 * 로그인 서버 주소만 읽음. 비밀번호·토큰은 여기 두지 않음.
 * 우선순위: 환경변수 → secrets/login.json → userData → 기본 공개 주소.
 */
export function loadRelayLoginUrl(): string {
  const fromEnv = (process.env.LTE_BRIDGE_LOGIN_URL || '').trim().replace(/\/$/, '');
  if (fromEnv) return fromEnv;

  const candidates = [
    path.join(projectRoot(), 'secrets', 'login.json'),
    path.join(process.resourcesPath || '', 'secrets', 'login.json'),
  ];
  try {
    candidates.push(path.join(app.getPath('userData'), 'login.json'));
  } catch {
    /* app 준비 전 */
  }
  for (const file of candidates) {
    try {
      if (!file || !fs.existsSync(file)) continue;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { loginUrl?: string };
      const url = (raw.loginUrl || '').trim().replace(/\/$/, '');
      if (url) return url;
    } catch {
      /* 다음 후보 */
    }
  }
  return DEFAULT_RELAY.loginUrl.replace(/\/$/, '');
}
