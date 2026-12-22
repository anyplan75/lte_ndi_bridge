import { loadRelayLoginUrl } from './loginSecrets';

export interface RelayLoginOk {
  ok: true;
  tenantId: string;
  token: string;
}

export interface RelayLoginFail {
  ok: false;
  error: string;
}

export type RelayLoginResult = RelayLoginOk | RelayLoginFail;

/**
 * 기본 Relay 로그인. 아이디·비밀번호만 보내고, 토큰은 응답으로만 받음.
 * 토큰·비밀번호를 로그에 남기지 않음.
 */
export async function loginRelayAccount(id: string, password: string): Promise<RelayLoginResult> {
  const loginId = id.trim();
  const pass = password;
  if (!loginId || !pass) {
    return { ok: false, error: '아이디와 비밀번호를 입력하세요.' };
  }

  const base = loadRelayLoginUrl();
  if (!base) {
    return { ok: false, error: '로그인 서버 주소가 없습니다.' };
  }

  const url = `${base}/login`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ id: loginId, password: pass }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body: { ok?: boolean; tenantId?: string; token?: string; error?: string } = {};
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      return { ok: false, error: '로그인 서버 응답을 읽지 못했습니다.' };
    }
    if (!res.ok || !body.ok) {
      return { ok: false, error: body.error || '아이디 또는 비밀번호가 올바르지 않습니다.' };
    }
    const tenantId = String(body.tenantId || '').trim();
    const token = String(body.token || '').trim();
    if (!tenantId || !token) {
      return { ok: false, error: '로그인 서버가 연결 정보를 주지 않았습니다.' };
    }
    return { ok: true, tenantId, token };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: aborted ? '로그인 서버 응답이 없습니다.' : '로그인 서버에 연결하지 못했습니다.',
    };
  } finally {
    clearTimeout(timer);
  }
}
