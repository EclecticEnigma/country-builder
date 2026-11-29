// Country Builder: this device's link to a country shared online (see
// shared.ts for the server side). What the device keeps: the join code, the
// admin PIN if it has one, the keys to the cities it made, and which of its
// islands (My towns ids) those cities stand on.

export interface Link {
  code: string;
  /** The admin PIN ('' for a member). */
  pin: string;
  /** City id → this device's key to it. */
  keys: Record<string, string>;
  /** City id → the My towns id of its island on this device. */
  towns: Record<string, string>;
  /** City id → the island version this device has. */
  vers: Record<string, number>;
  /** City id → a fingerprint of the island code last sent. */
  sent: Record<string, string>;
}

export const LINK_KEY = 'country-builder.online.v1';
const ENDPOINT = '/api/country';

export function loadLink(storage: Storage | null): Link | null {
  try {
    const raw = JSON.parse(storage?.getItem(LINK_KEY) ?? 'null');
    if (!raw || typeof raw.code !== 'string') return null;
    const obj = (v: unknown): Record<string, never> => (v && typeof v === 'object' ? (v as Record<string, never>) : {});
    return { code: raw.code, pin: typeof raw.pin === 'string' ? raw.pin : '', keys: obj(raw.keys), towns: obj(raw.towns), vers: obj(raw.vers), sent: obj(raw.sent) };
  } catch {
    return null;
  }
}

export function saveLink(storage: Storage | null, link: Link | null): void {
  try {
    if (link) storage?.setItem(LINK_KEY, JSON.stringify(link));
    else storage?.removeItem(LINK_KEY);
  } catch {
    // Storage full or refused: the link lasts until the page closes.
  }
}

/** One request to the shared-country server. Throws a reason a player can read. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the server's replies are read field by field by the caller
export async function call(body: Record<string, unknown>): Promise<any> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('The game could not reach the internet. Your country is still saved on this device.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? (res.status === 404 ? 'Sharing online only works on the game’s website.' : 'The server could not do that just now. Try again soon.'));
  return data;
}

/** A short fingerprint of an island code, to tell whether it changed since it was sent. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(36)}`;
}
