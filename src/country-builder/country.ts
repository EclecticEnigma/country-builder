// Country Builder (added on top of Little City): the player's country. A
// country has its facts (name, leader, flag, holidays) and its cities. A city
// is a named place on one of the player's islands (a My towns entry), so a
// country can hold several cities on one island, apart from each other, and
// cities on neighbouring islands too. Kept in this browser's localStorage and
// carried between browsers as a .json country file that holds the islands too.

/* eslint-disable @typescript-eslint/no-explicit-any -- cleanCountry and readCountryFile check untrusted JSON field by field */

export type FlagPattern = 'across' | 'down' | 'cross' | 'saltire' | 'corner' | 'plain';

export interface Holiday {
  id: string;
  name: string;
  /** "MM-DD": the same day every year. */
  date: string;
  /** A city id, or '' for the whole country. */
  city: string;
  about: string;
}

export interface City {
  id: string;
  name: string;
  /** The My towns id of the island the city is on. */
  town: string;
  /** Where the city's name stands: [x, level, z] in grid units. */
  at: [number, number, number];
  mayor: string;
  founded: string;
  motto: string;
  facts: string;
  /** Who made the city (a student's name, when cities come from several players). */
  author: string;
  /** How far up (-1) or down (1) the island sits in the country view's line. */
  lift: number;
}

export interface Country {
  name: string;
  leaderTitle: string;
  leader: string;
  motto: string;
  founded: string;
  language: string;
  currency: string;
  animal: string;
  anthem: string;
  facts: string;
  capital: string;
  flag: { pattern: FlagPattern; colors: [string, string, string]; symbol: string; picture: string };
  holidays: Holiday[];
  cities: City[];
}

export const COUNTRY_KEY = 'country-builder.country.v1';
export const FILE_KIND = 'country-builder';

export const SYMBOLS = ['', '★', '☀', '☾', '▲', '◆', '♛', '✿', '⚓', '❄', '♥', '✦', '⚔', '☘', '♞', '⛰'];
export const PATTERNS: Record<FlagPattern, string> = {
  across: 'Stripes across',
  down: 'Stripes down',
  cross: 'Cross',
  saltire: 'Diagonal cross',
  corner: 'Corner box',
  plain: 'One colour',
};

export const newId = (): string => Math.random().toString(36).slice(2, 10);

export function blankCountry(): Country {
  return {
    name: 'My Country',
    leaderTitle: 'Leader',
    leader: '',
    motto: '',
    founded: '',
    language: '',
    currency: '',
    animal: '',
    anthem: '',
    facts: '',
    capital: '',
    flag: { pattern: 'across', colors: ['#c8423b', '#fdfaf3', '#3a5fcd'], symbol: '★', picture: '' },
    holidays: [],
    cities: [],
  };
}

const str = (v: unknown, max = 600): string => (typeof v === 'string' ? v.slice(0, max) : '');
const hex = (v: unknown, fallback: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback);
const mmdd = (v: unknown): string => (typeof v === 'string' && /^\d\d-\d\d$/.test(v) ? v : '');

/** Anything read from storage or a file, made into a whole, safe Country. */
export function cleanCountry(raw: unknown): Country {
  const base = blankCountry();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, any>;
  const f = (r.flag ?? {}) as Record<string, any>;
  const colors = Array.isArray(f.colors) ? f.colors : [];
  const cities: City[] = (Array.isArray(r.cities) ? r.cities : []).slice(0, 60).map((c: any) => ({
    id: str(c?.id, 20) || newId(),
    name: str(c?.name, 60) || 'New city',
    town: str(c?.town, 60),
    at: Array.isArray(c?.at) && c.at.length === 3 && c.at.every((n: unknown) => typeof n === 'number' && isFinite(n)) ? [c.at[0], c.at[1], c.at[2]] : [24, 1, 24],
    mayor: str(c?.mayor, 60),
    founded: str(c?.founded, 60),
    motto: str(c?.motto, 120),
    facts: str(c?.facts, 1200),
    author: str(c?.author, 60),
    lift: typeof c?.lift === 'number' && isFinite(c.lift) ? Math.max(-1, Math.min(1, c.lift)) : 0,
  }));
  const cityIds = new Set(cities.map((c) => c.id));
  return {
    name: str(r.name, 60) || base.name,
    leaderTitle: str(r.leaderTitle, 40) || base.leaderTitle,
    leader: str(r.leader, 60),
    motto: str(r.motto, 120),
    founded: str(r.founded, 60),
    language: str(r.language, 60),
    currency: str(r.currency, 60),
    animal: str(r.animal, 60),
    anthem: str(r.anthem, 120),
    facts: str(r.facts, 2000),
    capital: cityIds.has(str(r.capital, 20)) ? str(r.capital, 20) : '',
    flag: {
      pattern: (Object.keys(PATTERNS) as FlagPattern[]).includes(f.pattern) ? f.pattern : base.flag.pattern,
      colors: [hex(colors[0], base.flag.colors[0]), hex(colors[1], base.flag.colors[1]), hex(colors[2], base.flag.colors[2])],
      symbol: SYMBOLS.includes(f.symbol) ? f.symbol : base.flag.symbol,
      // A picture is a small JPEG or PNG the game made itself (see shrinkPicture).
      picture: typeof f.picture === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(f.picture) && f.picture.length < 200_000 ? f.picture : '',
    },
    holidays: (Array.isArray(r.holidays) ? r.holidays : []).slice(0, 60).map((h: any) => ({
      id: str(h?.id, 20) || newId(),
      name: str(h?.name, 60) || 'Holiday',
      date: mmdd(h?.date),
      city: cityIds.has(str(h?.city, 20)) ? str(h?.city, 20) : '',
      about: str(h?.about, 300),
    })),
    cities,
  };
}

export function loadCountry(storage: Pick<Storage, 'getItem'> | null): Country | null {
  try {
    const raw = storage?.getItem(COUNTRY_KEY);
    return raw ? cleanCountry(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveCountry(storage: Pick<Storage, 'setItem'> | null, c: Country): boolean {
  try {
    storage?.setItem(COUNTRY_KEY, JSON.stringify(c));
    return !!storage;
  } catch {
    return false;
  }
}

// ── holidays ─────────────────────────────────────────────────────────────

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function todayMMDD(now = new Date()): string {
  return `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function dateText(mmdd: string): string {
  const [m, d] = mmdd.split('-').map(Number);
  return m && d ? `${MONTHS[m - 1]} ${d}` : 'No date yet';
}

/** Days from today to the holiday's next turn (0 = today). */
export function daysUntil(mmdd: string, now = new Date()): number {
  const [m, d] = mmdd.split('-').map(Number);
  if (!m || !d) return Infinity;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(now.getFullYear(), m - 1, d);
  if (next < today) next = new Date(now.getFullYear() + 1, m - 1, d);
  return Math.round((next.getTime() - today.getTime()) / 86_400_000);
}

export function holidaysToday(c: Country, now = new Date()): Holiday[] {
  const t = todayMMDD(now);
  return c.holidays.filter((h) => h.date === t);
}

export function whereText(c: Country, h: Holiday): string {
  return c.cities.find((x) => x.id === h.city)?.name ?? c.name;
}

// ── the country file ─────────────────────────────────────────────────────

export interface IslandOut {
  id: string;
  name: string;
  /** The island's Little City share code (src/world/save.ts). */
  code: string;
}

export interface CountryFile {
  kind: typeof FILE_KIND;
  version: 1;
  saved: string;
  country: Country;
  islands: IslandOut[];
}

export function countryFile(c: Country, islands: IslandOut[], now = new Date()): CountryFile {
  return { kind: FILE_KIND, version: 1, saved: now.toISOString(), country: c, islands };
}

/** A country file read back: its country, and the islands it carried. Throws a reason if it is not one. */
export function readCountryFile(text: string): { country: Country; islands: IslandOut[] } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a country file.');
  }
  if (!data || data.kind !== FILE_KIND) throw new Error('That file is not a country file.');
  if (data.version !== 1) throw new Error('That country file comes from a newer version of the game.');
  const islands: IslandOut[] = (Array.isArray(data.islands) ? data.islands : [])
    .filter((i: any) => i && typeof i.id === 'string' && typeof i.code === 'string' && i.code.length < 200_000)
    .slice(0, 30)
    .map((i: any) => ({ id: str(i.id, 60), name: str(i.name, 60) || 'Island', code: i.code }));
  return { country: cleanCountry(data.country), islands };
}

export function fileNameOf(c: Country): string {
  return `${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-country'}.country.json`;
}

// ── the city file: one player's city, carried to the country's keeper ────

export const CITY_KIND = 'country-builder-city';

export interface CityFile {
  kind: typeof CITY_KIND;
  version: 1;
  saved: string;
  /** The country the city was made for (only shown, never trusted). */
  country: string;
  city: City;
  island: IslandOut;
}

export function cityFile(countryName: string, city: City, island: IslandOut, now = new Date()): CityFile {
  return { kind: CITY_KIND, version: 1, saved: now.toISOString(), country: countryName, city, island };
}

/** A city file read back. Throws a reason if it is not one. */
export function readCityFile(text: string): { country: string; city: City; island: IslandOut } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a city file.');
  }
  if (data?.kind === FILE_KIND) throw new Error('That is a whole country file. Open it with "Open a country file".');
  if (!data || data.kind !== CITY_KIND) throw new Error('That file is not a city file.');
  if (data.version !== 1) throw new Error('That city file comes from a newer version of the game.');
  const i = data.island;
  if (!i || typeof i.code !== 'string' || i.code.length >= 200_000) throw new Error('That city file has no island in it.');
  const city = cleanCountry({ cities: [data.city] }).cities[0]!;
  return { country: str(data.country, 60), city, island: { id: str(i.id, 60) || city.town, name: str(i.name, 60) || city.name, code: i.code } };
}

export function cityFileName(c: City): string {
  return `${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-city'}.city.json`;
}
