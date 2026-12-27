import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSecArchiveUrl } from '../src/sec-url.ts';

test('SEC importer accepts only official archive filing documents', () => {
  const url = validateSecArchiveUrl('https://www.sec.gov/Archives/edgar/data/882184/000088218425000024/dhi-20250331.htm?source=search#part');
  assert.equal(url.origin, 'https://www.sec.gov');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
});

test('SEC importer rejects insecure, spoofed and non-archive URLs', () => {
  for (const url of [
    'http://www.sec.gov/Archives/edgar/data/1/1/file.htm',
    'https://www.sec.gov.attacker.invalid/Archives/edgar/data/1/1/file.htm',
    'https://www.sec.gov/Archives/edgar/data/1/1/file.txt',
    'https://example.org/Archives/edgar/data/1/1/file.htm',
    'https://user@www.sec.gov/Archives/edgar/data/1/1/file.htm'
  ]) assert.throws(() => validateSecArchiveUrl(url));
});
