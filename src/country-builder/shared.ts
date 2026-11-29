// Country Builder: a country shared online, worked out apart from where it is
// kept (netlify/functions/country.mts keeps it in Netlify Blobs), so it can be
// tested. No logins: a country has a join code anyone can type,
// and a secret admin PIN for its keeper. Whoever adds a city gets a key to it,
// kept on their device, so only they (and the admin) change it.
//
// Imports stay relative: the Netlify function is bundled without the app's "@/" alias.

/* eslint-disable @typescript-eslint/no-explicit-any -- requests are untrusted JSON, checked field by field */

import { cleanCountry, type City, type Country } from './country';

export interface SharedRecord {
  country: Country;
  /** City id → its island's share code. */
  codes: Record<string, string>;
  /** City id → how many times its island has been sent (so players fetch only what changed). */
  vers: Record<string, number>;
  /** City id → the hash of its key. */
  keys: Record<string, string>;
  /** The hash of the admin PIN. */
  pin: string;
  rev: number;
}

export interface Tools {
  hash(text: string): Promise<string>;
  /** A fresh random secret of this many characters. */
  secret(length: number): string;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
  /** The record to keep, when it changed. */
  save?: SharedRecord;
}

export const MAX_CITIES = 60;
/** All islands together, in characters: Netlify Blobs takes far more, but a page has to download them. */
export const MAX_CODES = 6_000_000;
const MAX_CODE = 300_000;

const isCode = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < MAX_CODE;
const codesSize = (codes: Record<string, string>): number => Object.values(codes).reduce((n, c) => n + c.length, 0);
const fail = (status: number, error: string): Reply => ({ status, body: { error } });

/** The country with its cities' fields, nothing secret. */
const publicView = (rec: SharedRecord, have: Record<string, unknown>): Record<string, unknown> => ({
  country: rec.country,
  rev: rec.rev,
  vers: rec.vers,
  // Only the islands this player does not have yet, or has an older copy of.
  codes: Object.fromEntries(Object.entries(rec.codes).filter(([id]) => have[id] !== rec.vers[id])),
});

/** Only a city's own fields: where it is kept and its place in line are not a player's to send. */
const cityFields = (raw: unknown): Omit<City, 'town' | 'lift'> | null => {
  const c = cleanCountry({ cities: [raw] }).cities[0];
  if (!c || !raw || typeof (raw as any).id !== 'string') return null;
  const { town: _town, lift: _lift, ...fields } = c;
  return fields;
};

/** A country made shared: its record, the PIN and a key for each of its cities. */
export async function create(raw: any, tools: Tools): Promise<Reply & { pin?: string }> {
  const country = cleanCountry(raw?.country);
  const codes: Record<string, string> = {};
  const vers: Record<string, number> = {};
  const keys: Record<string, string> = {};
  const given: Record<string, string> = {};
  for (const c of country.cities) {
    const code = raw?.islands?.[c.id];
    if (isCode(code)) {
      codes[c.id] = code;
      vers[c.id] = 1;
    }
    given[c.id] = tools.secret(16);
    keys[c.id] = await tools.hash(given[c.id]!);
    c.town = '';
  }
  if (codesSize(codes) > MAX_CODES) return fail(413, 'These islands are too big to share together.');
  const pin = tools.secret(8);
  const rec: SharedRecord = { country, codes, vers, keys, pin: await tools.hash(pin), rev: 1 };
  return { status: 200, body: { pin, keys: given, ...publicView(rec, {}) }, save: rec, pin };
}

/** Answers one request about a shared country that exists. */
export async function respond(rec: SharedRecord, req: any, tools: Tools): Promise<Reply> {
  const action = req?.action;
  if (action === 'get') return { status: 200, body: publicView(rec, req.have && typeof req.have === 'object' ? req.have : {}) };

  if (action === 'checkPin') {
    return (await tools.hash(String(req.pin ?? ''))) === rec.pin ? { status: 200, body: { ok: true } } : fail(403, 'That PIN is not right.');
  }

  if (action === 'addCity') {
    const fields = cityFields(req.city);
    if (!fields) return fail(400, 'That kingdom could not be read.');
    if (rec.country.cities.length >= MAX_CITIES) return fail(409, `This country is full (${MAX_CITIES} kingdoms).`);
    if (!isCode(req.island)) return fail(400, 'That kingdom has no island.');
    if (codesSize(rec.codes) + req.island.length > MAX_CODES) return fail(413, 'The country has no room for another island.');
    const id = rec.country.cities.some((c) => c.id === fields.id) ? tools.secret(10) : fields.id;
    const key = tools.secret(16);
    const next: SharedRecord = structuredClone(rec);
    next.country.cities.push({ ...fields, id, town: '', lift: 0 });
    if (!next.country.capital) next.country.capital = id;
    next.codes[id] = req.island;
    next.vers[id] = 1;
    next.keys[id] = await tools.hash(key);
    next.rev++;
    return { status: 200, body: { id, key, ...publicView(next, {}) }, save: next };
  }

  if (action === 'updateCity') {
    const id = String(req.id ?? '');
    const city = rec.country.cities.find((c) => c.id === id);
    if (!city) return fail(404, 'That kingdom is no longer in the country.');
    const owner = rec.keys[id] !== undefined && (await tools.hash(String(req.key ?? ''))) === rec.keys[id];
    const admin = !owner && (await tools.hash(String(req.pin ?? ''))) === rec.pin;
    if (!owner && !admin) return fail(403, 'Only the kingdom’s maker or the admin can change it.');
    const next: SharedRecord = structuredClone(rec);
    const at = next.country.cities.findIndex((c) => c.id === id);
    const fields = req.city ? cityFields({ ...req.city, id }) : null;
    if (fields) next.country.cities[at] = { ...next.country.cities[at]!, ...fields, id };
    if (req.island !== undefined) {
      if (!isCode(req.island)) return fail(400, 'That island could not be read.');
      if (codesSize(next.codes) - (next.codes[id]?.length ?? 0) + req.island.length > MAX_CODES) return fail(413, 'The country has no room for an island that big.');
      next.codes[id] = req.island;
      next.vers[id] = (next.vers[id] ?? 0) + 1;
    }
    next.rev++;
    return { status: 200, body: { ok: true, rev: next.rev, vers: next.vers }, save: next };
  }

  if (action === 'admin') {
    if ((await tools.hash(String(req.pin ?? ''))) !== rec.pin) return fail(403, 'Only the admin can change the country.');
    const facts = cleanCountry(req.country);
    const removed = new Set<string>(Array.isArray(req.removed) ? req.removed.map(String) : []);
    const edited = new Map(facts.cities.map((c) => [c.id, c]));
    const order: string[] = Array.isArray(req.order) ? req.order.map(String) : [];
    const next: SharedRecord = structuredClone(rec);
    const kept = next.country.cities.filter((c) => !removed.has(c.id));
    // The admin's order first; cities added meanwhile (not in it yet) keep their place at the end.
    const rank = (c: City): number => (order.includes(c.id) ? order.indexOf(c.id) : order.length + kept.indexOf(c));
    const cities = [...kept]
      .sort((a, b) => rank(a) - rank(b))
      .map((c) => {
        const mine = edited.get(c.id);
        if (!mine) return c;
        const fields = Array.isArray(req.edits) && req.edits.includes(c.id) ? cityFields(mine) : null;
        return { ...c, ...(fields ?? {}), id: c.id, town: '', lift: mine.lift };
      });
    for (const id of removed) {
      delete next.codes[id];
      delete next.vers[id];
      delete next.keys[id];
    }
    const ids = new Set(cities.map((c) => c.id));
    next.country = {
      ...facts,
      cities,
      capital: ids.has(facts.capital) ? facts.capital : (cities[0]?.id ?? ''),
      holidays: facts.holidays.map((h) => (h.city && !ids.has(h.city) ? { ...h, city: '' } : h)),
    };
    next.rev++;
    return { status: 200, body: { ok: true, ...publicView(next, req.have ?? {}) }, save: next };
  }

  return fail(400, 'The game asked for something this server does not know.');
}

/** A join code: easy to read aloud and type (no 0/O or 1/I/L). */
export const JOIN_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const cleanJoinCode = (v: unknown): string => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
