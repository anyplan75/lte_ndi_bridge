/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 * 원격 카탈로그 캐시. 실패해도 번들 deviceCatalog 폴백.
 */
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEVICE_COMPANIES, DEVICE_PRODUCTS } from '../shared/deviceCatalog';

const CACHE = 'catalog-devices-cache.json';

export interface CatalogCacheFile {
  version: string;
  updatedAtMs: number;
  companies: unknown[];
  products: unknown[];
  source: 'api' | 'bundle';
}

export function bundledCatalog(): CatalogCacheFile {
  return {
    version: 'bundled',
    updatedAtMs: Date.now(),
    companies: [...DEVICE_COMPANIES],
    products: [...DEVICE_PRODUCTS],
    source: 'bundle',
  };
}

export function readCatalogCache(): CatalogCacheFile {
  try {
    const p = path.join(app.getPath('userData'), CACHE);
    const j = JSON.parse(fs.readFileSync(p, 'utf8')) as CatalogCacheFile;
    if (Array.isArray(j.companies) && Array.isArray(j.products)) return j;
  } catch {
    /* fallthrough */
  }
  return bundledCatalog();
}

export async function syncCatalogFromApi(apiBaseUrl: string): Promise<CatalogCacheFile> {
  const base = apiBaseUrl.replace(/\/$/, '');
  if (!base) return readCatalogCache();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${base}/v1/catalog/devices`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return readCatalogCache();
    const j = (await res.json()) as CatalogCacheFile;
    if (!Array.isArray(j.companies) || !Array.isArray(j.products) || j.products.length === 0) {
      return readCatalogCache();
    }
    const out: CatalogCacheFile = {
      version: j.version || 'api',
      updatedAtMs: j.updatedAtMs || Date.now(),
      companies: j.companies,
      products: j.products,
      source: 'api',
    };
    fs.writeFileSync(path.join(app.getPath('userData'), CACHE), JSON.stringify(out), { mode: 0o600 });
    return out;
  } catch {
    return readCatalogCache();
  }
}
