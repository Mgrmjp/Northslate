import type { z } from 'zod';
import { WorkerError } from '../worker-error';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function retryAfter(response: Response) {
  const header = response.headers.get('Retry-After');
  if (header && /^\d+$/.test(header.trim())) return Number(header.trim()) * 1000;
  const reset = response.headers.get('x-ratelimit-reset');
  if (reset && /^\d+$/.test(reset.trim())) return Math.max(0, Number(reset.trim()) * 1000 - Date.now());
  return 5000;
}

export async function fetchJson<T>(url: URL, init: RequestInit, schema: z.ZodType<T>, label: string) {
  for (let attempt = 0; attempt <= 4; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init, redirect: 'error', signal: AbortSignal.timeout(15000),
      });
    } catch {
      if (attempt === 4) throw new WorkerError(`${label}: request failed`);
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (response.status === 429) {
      const wait = retryAfter(response);
      if (attempt === 4 || wait > 90000) throw new WorkerError(`${label}: rate limited`);
      await sleep(wait);
      continue;
    }
    if (response.status >= 500 && attempt < 4) {
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (!response.ok) throw new WorkerError(`${label}: HTTP ${response.status}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new WorkerError(`${label}: invalid JSON response`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new WorkerError(`${label}: invalid response`);
    return parsed.data;
  }
  throw new WorkerError(`${label}: request failed`);
}
