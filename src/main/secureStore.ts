/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * 로컬 설정 파일 암호화를 위한 열쇠 — OS safeStorage에 보관합니다.
 */
import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const KEY_FILE = '.lte-ndi-store-key';

/** electron-store encryptionKey 용 32바이트 헥스 문자열 */
export function getStoreEncryptionKey(): string {
  const keyPath = path.join(app.getPath('userData'), KEY_FILE);
  try {
    if (fs.existsSync(keyPath)) {
      const buf = fs.readFileSync(keyPath);
      if (safeStorage.isEncryptionAvailable()) {
        try {
          return safeStorage.decryptString(buf);
        } catch {
          /* 구형 평문 파일 호환 */
        }
      }
      const asText = buf.toString('utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(asText)) return asText;
    }
  } catch {
    /* 새로 발급 */
  }

  const key = crypto.randomBytes(32).toString('hex');
  try {
    if (safeStorage.isEncryptionAvailable()) {
      fs.writeFileSync(keyPath, safeStorage.encryptString(key), { mode: 0o600 });
    } else {
      fs.writeFileSync(keyPath, key, { mode: 0o600 });
    }
  } catch {
    /* 저장 실패해도 세션 키로 동작 */
  }
  return key;
}
