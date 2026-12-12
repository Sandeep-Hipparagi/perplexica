import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolves a writable base directory for local Vane state (`data/`).
 * Falls back to `/tmp/vane-data` on Vercel where the deployment bundle is read-only.
 */
export function resolveVaneDataRoot(): string {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim().length > 0) {
    return process.env.DATA_DIR;
  }
  if (process.env.VERCEL === '1' || process.env.VERCEL === 'true') {
    return '/tmp/vane-data';
  }
  return process.cwd();
}

export function resolveDataSubdir(...segments: string[]): string {
  const target = path.join(resolveVaneDataRoot(), 'data', ...segments);
  const dir = path.extname(target) ? path.dirname(target) : target;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return target;
}
