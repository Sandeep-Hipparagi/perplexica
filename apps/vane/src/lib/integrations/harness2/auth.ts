import crypto from 'node:crypto';
import { readRootEnvValue } from './config';

export function getHarness2BridgeSecret(): string {
  const val =
    process.env.HARNESS2_BRIDGE_SECRET ??
    readRootEnvValue('HARNESS2_BRIDGE_SECRET') ??
    '';
  return val.trim();
}

export function getHarness2AuthHeaders(): Record<string, string> {
  const secret = getHarness2BridgeSecret();
  return secret ? { Authorization: `Bearer ${secret}` } : {};
}

export function verifyHarness2BridgeRequest(req: Request): boolean {
  const expected = getHarness2BridgeSecret();
  if (!expected) {
    return true;
  }

  const header = req.headers.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) {
    return false;
  }

  const provided = header.slice(7).trim();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedHash, providedHash);
}
