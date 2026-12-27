const SEC_HOSTS = new Set(['www.sec.gov', 'sec.gov']);

export function validateSecArchiveUrl(input: string): URL {
  let url;
  try { url = new URL(input); }
  catch { throw new Error('Provide a valid HTTPS SEC filing URL.'); }
  if (url.protocol !== 'https:' || !SEC_HOSTS.has(url.hostname) || url.port || url.username || url.password) {
    throw new Error('Only the official HTTPS SEC host is allowed.');
  }
  if (!url.pathname.startsWith('/Archives/edgar/data/') || !url.pathname.endsWith('.htm')) {
    throw new Error('Only SEC EDGAR filing documents in the Archives path are allowed.');
  }
  url.search = '';
  url.hash = '';
  return url;
}
