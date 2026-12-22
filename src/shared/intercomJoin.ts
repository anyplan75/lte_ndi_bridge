/**
 * 스마트인터컴 입장 매핑.
 * 이름·전화번호·비밀번호로 로그인한 뒤 초대 비밀번호로 입장. 소속은 선택.
 * 서버 주소·비밀번호 값은 여기 두지 않습니다.
 */
import type { IntercomAffiliation } from './types';

export interface IntercomJoinSpec {
  role: 'mid' | 'crew';
  channel: 'ALL' | 'VIDEO' | 'AUDIO' | 'LIGHT' | 'FLOOR';
  branchPath?: string;
  label: string;
}

export const INTERCOM_AFFILIATIONS: Array<{ id: IntercomAffiliation; label: string }> = [
  { id: 'video', label: '영상감독' },
  { id: 'audio', label: '음향감독' },
  { id: 'lighting', label: '조명감독' },
  { id: 'floor', label: '무대감독' },
  { id: 'crew-video', label: '팀원 · 영상' },
  { id: 'crew-audio', label: '팀원 · 음향' },
  { id: 'crew-lighting', label: '팀원 · 조명' },
  { id: 'crew-floor', label: '팀원 · 무대' },
];

export function intercomJoinSpec(affiliation: IntercomAffiliation): IntercomJoinSpec {
  switch (affiliation) {
    case 'video':
      return { role: 'mid', channel: 'VIDEO', branchPath: '2', label: '영상감독' };
    case 'audio':
      return { role: 'mid', channel: 'AUDIO', branchPath: '1', label: '음향감독' };
    case 'lighting':
      return { role: 'mid', channel: 'LIGHT', branchPath: '3', label: '조명감독' };
    case 'floor':
      return { role: 'mid', channel: 'FLOOR', branchPath: '4', label: '무대감독' };
    case 'crew-audio':
      return { role: 'crew', channel: 'AUDIO', branchPath: '1', label: '팀원 · 음향' };
    case 'crew-lighting':
      return { role: 'crew', channel: 'LIGHT', branchPath: '3', label: '팀원 · 조명' };
    case 'crew-floor':
      return { role: 'crew', channel: 'FLOOR', branchPath: '4', label: '팀원 · 무대' };
    case 'crew-video':
    default:
      return { role: 'crew', channel: 'VIDEO', branchPath: '2', label: '팀원 · 영상' };
  }
}

/** 대략 지연 = SRT 버퍼 + 디코드·NDI 여유 */
export function estimateDelayMs(latencyMs: number, pipelineMs = 280): number {
  return Math.max(0, Math.round(latencyMs + pipelineMs));
}

/** 전화번호에서 숫자만 남김. 10~11자리가 아니면 빈 문자열 */
export function digitsPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 11) return '';
  return digits;
}

/** 이름·전화·로그인 비밀번호·초대 비밀번호가 있어야 입장 */
export function canJoinIntercom(input: {
  nickname: string;
  phone: string;
  password: string;
  inviteSecret: string;
}): boolean {
  return (
    input.nickname.trim().length > 0 &&
    digitsPhone(input.phone).length > 0 &&
    input.password.trim().length >= 4 &&
    input.inviteSecret.trim().length >= 4
  );
}
