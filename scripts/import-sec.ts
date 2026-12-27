import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSecArchiveUrl } from '../src/sec-url.ts';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
await loadLocalEnv(resolve(ROOT, '.env.local'));
const input = process.argv[2];
if (!input) {
  process.stderr.write('Usage: npm run import:sec -- https://www.sec.gov/Archives/edgar/data/.../*.htm\n');
  process.exit(2);
}
const userAgent = process.env.SEC_USER_AGENT || '';
if (userAgent.length < 12 || !/\b(contact|mailto)\b/i.test(userAgent) || !userAgent.includes('@')) {
  process.stderr.write('Set SEC_USER_AGENT to a descriptive application name and contact email.\n');
  process.exit(2);
}

let url;
try { url = validateSecArchiveUrl(input); }
catch (error: unknown) { process.stderr.write(`${error instanceof Error ? error.message : 'Invalid URL.'}\n`); process.exit(2); }
const cacheDir = resolve(ROOT, '.sec-cache');
const cacheFile = resolve(cacheDir, `${createHash('sha256').update(url.href).digest('hex')}.html`);
await mkdir(cacheDir, { recursive: true, mode: 0o700 });
try {
  const info = await stat(cacheFile);
  if (info.size) { process.stdout.write(`Cached SEC filing is ready: ${cacheFile}\n`); process.exit(0); }
} catch {}

let lastError: Error | undefined;
for (let attempt = 0; attempt < 4; attempt += 1) {
  if (attempt) await new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(8000, 1000 * 2 ** (attempt - 1))));
  try {
    const response = await fetch(url, { headers: { 'user-agent': userAgent, accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
    if (response.status === 429 || response.status >= 500) throw new Error(`Temporary SEC response ${response.status}.`);
    if (!response.ok) throw new Error(`SEC response ${response.status}.`);
    const html = await response.text();
    if (html.length < 1000 || !/<html|<HTML/i.test(html)) throw new Error('Response did not look like an SEC filing document.');
    await writeFile(cacheFile, html, { encoding: 'utf8', mode: 0o600, flag: 'wx' }).catch(async (error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    process.stdout.write(`Cached verified-host SEC filing: ${cacheFile}\n`);
    process.exit(0);
  } catch (error: unknown) { lastError = error instanceof Error ? error : new Error('Unknown SEC import error.'); }
}
process.stderr.write(`SEC import failed after retries: ${lastError?.message || 'unknown error'}\n`);
process.exit(1);

async function loadLocalEnv(path: string): Promise<void> {
  try {
    const raw = await readFile(path, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!match || process.env[match[1]]) continue;
      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[match[1]] = value;
    }
  } catch {}
}
