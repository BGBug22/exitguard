// Minimal JSON HTTP helper with timeout. A 429 is a hard stop: no retries, no workarounds.
export class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} from ${new URL(url).host}${body ? `: ${String(body).slice(0, 160)}` : ''}`);
    this.status = status;
    this.rateLimited = status === 429;
  }
}

export async function fetchJson(url, { method = 'GET', headers = {}, body, timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method,
      headers: { accept: 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      redirect: 'error',
    });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status, url, text);
    try { return JSON.parse(text); } catch { throw new HttpError(res.status, url, 'non-JSON response'); }
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Timeout after ${timeoutMs} ms calling ${new URL(url).host}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
