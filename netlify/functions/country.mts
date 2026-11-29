// Country Builder: the shared-country server. One POST endpoint; each country
// is one JSON blob in Netlify Blobs, written only if nobody else wrote it
// first (an etag check), so two people adding cities at once both land.
import { getStore } from '@netlify/blobs';
import { create, respond, cleanJoinCode, JOIN_LETTERS, type SharedRecord, type Tools } from '../../src/country-builder/shared';

const tools: Tools = {
  async hash(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`country-builder:${text}`));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
  secret(length) {
    const pick = crypto.getRandomValues(new Uint8Array(length));
    return [...pick].map((b) => JOIN_LETTERS[b % JOIN_LETTERS.length]).join('');
  },
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json(405, { error: 'POST only.' });
  if (Number(req.headers.get('content-length') ?? 0) > 1_000_000) return json(413, { error: 'That is too much to send at once.' });
  let body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- checked in shared.ts
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'That request could not be read.' });
  }
  const store = getStore({ name: 'countries', consistency: 'strong' });

  if (body?.action === 'create') {
    const made = await create(body, tools);
    if (!made.save) return json(made.status, made.body);
    for (let tries = 0; tries < 5; tries++) {
      const code = tools.secret(6);
      const put = await store.setJSON(code, made.save, { onlyIfNew: true });
      if (put.modified) return json(200, { ...made.body, code });
    }
    return json(503, { error: 'No join code was free. Try again.' });
  }

  const code = cleanJoinCode(body?.code);
  if (code.length < 4) return json(400, { error: 'Type the join code from the country’s admin.' });
  for (let tries = 0; tries < 4; tries++) {
    const got = await store.getWithMetadata(code, { type: 'json' });
    if (!got) return json(404, { error: `No country has the join code ${code}.` });
    const reply = await respond(got.data as SharedRecord, body, tools);
    if (!reply.save) return json(reply.status, reply.body);
    const put = await store.setJSON(code, reply.save, { onlyIfMatch: got.etag });
    if (put.modified) return json(reply.status, reply.body);
    // Someone else wrote first: read again and redo.
  }
  return json(409, { error: 'Many people are saving at once. Try again in a moment.' });
};

export const config = { path: '/api/country' };
