import fs from 'node:fs';
import path from 'node:path';
import { getConfiguredModelProviderById } from '@/lib/config/serverRegistry';
import type { ModelConfig } from './contracts';

export interface Harness2BridgeSettings {
  harness2Url: string;
  vaneInternalUrl: string;
  recursionMode: 'parallel' | 'sequential' | 'direct';
  k: number;
  enableWebSearch: boolean;
}

export function readRootEnvValue(key: string): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '..', '.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    try {
      const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const eqIdx = line.indexOf('=');
        const k = line.slice(0, eqIdx).trim();
        if (k !== key) continue;
        let v = line.slice(eqIdx + 1).trim();
        if (
          v.length >= 2 &&
          ((v.startsWith('"') && v.endsWith('"')) ||
            (v.startsWith("'") && v.endsWith("'")))
        ) {
          v = v.slice(1, -1);
        }
        return v || undefined;
      }
    } catch {
      // Ignore unreadable .env
    }
  }
  return undefined;
}

function readUnifiedTomlValue(section: string, key: string): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), 'config.unified.toml'),
    path.resolve(process.cwd(), '..', '..', 'config.unified.toml'),
  ];
  for (const tomlPath of candidates) {
    if (!fs.existsSync(tomlPath)) continue;
    try {
      const content = fs.readFileSync(tomlPath, 'utf-8');
      let currentSection = '';
      for (const raw of content.split(/\r?\n/)) {
        const line = raw.replace(/#.*$/, '').trim();
        if (!line) continue;
        const secMatch = line.match(/^\[(.+)\]$/);
        if (secMatch) {
          currentSection = secMatch[1].trim();
          continue;
        }
        if (currentSection !== section || !line.includes('=')) continue;
        const eqIdx = line.indexOf('=');
        const k = line.slice(0, eqIdx).trim();
        if (k !== key) continue;
        const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        return val || undefined;
      }
    } catch {
      // Ignore parse errors
    }
  }
  return undefined;
}

export function getHarness2Settings(): Harness2BridgeSettings {
  const harness2Url =
    process.env.HARNESS2_URL ||
    readRootEnvValue('HARNESS2_URL') ||
    readUnifiedTomlValue('services', 'harness2_url') ||
    'http://127.0.0.1:8001';

  const vaneInternalUrl =
    process.env.VANE_INTERNAL_URL ||
    readRootEnvValue('VANE_INTERNAL_URL') ||
    readUnifiedTomlValue('services', 'vane_url') ||
    'http://127.0.0.1:3000';

  const modeRaw =
    process.env.HARNESS2_RECURSION_MODE ||
    readRootEnvValue('HARNESS2_RECURSION_MODE') ||
    readUnifiedTomlValue('harness2', 'default_recursion_mode') ||
    'parallel';
  const recursionMode =
    modeRaw === 'sequential' || modeRaw === 'direct' ? modeRaw : 'parallel';

  const kRaw = Number(
    process.env.HARNESS2_RECURSION_K ||
      readRootEnvValue('HARNESS2_RECURSION_K') ||
      readUnifiedTomlValue('harness2', 'default_k') ||
      '1',
  );
  const k = Number.isFinite(kRaw) && kRaw >= 1 && kRaw <= 4 ? kRaw : 1;

  const webRaw =
    process.env.HARNESS2_ENABLE_WEB_SEARCH ||
    readRootEnvValue('HARNESS2_ENABLE_WEB_SEARCH') ||
    'true';

  return {
    harness2Url: harness2Url.replace(/\/+$/, ''),
    vaneInternalUrl: vaneInternalUrl.replace(/\/+$/, ''),
    recursionMode,
    k,
    enableWebSearch: webRaw !== 'false' && webRaw !== '0',
  };
}

export function resolveModelConfigForHarness2(input: {
  chatProviderId: string;
  chatModelKey: string;
  embeddingProviderId?: string;
  embeddingModelKey?: string;
}): ModelConfig {
  const provider = getConfiguredModelProviderById(input.chatProviderId);
  const cfg = provider?.config ?? {};
  return {
    providerType: provider?.type || 'openai',
    providerId: input.chatProviderId,
    modelKey: input.chatModelKey,
    baseURL: cfg.baseURL ? String(cfg.baseURL) : null,
    apiKey: cfg.apiKey ? String(cfg.apiKey) : null,
    embeddingProviderId: input.embeddingProviderId ?? null,
    embeddingModelKey: input.embeddingModelKey ?? null,
  };
}
