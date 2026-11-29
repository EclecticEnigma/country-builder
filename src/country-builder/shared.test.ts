import { describe, expect, it } from 'vitest';
import { blankCountry, cityFile, readCityFile } from './country';
import { create, respond, type SharedRecord, type Tools } from './shared';

let n = 0;
const tools: Tools = { hash: async (t) => `h(${t})`, secret: (len) => String(++n).padStart(len, 'S') };
const city = (id: string, name: string) => ({ id, name, town: 't-' + id, at: [1, 1, 1] as [number, number, number], mayor: '', founded: '', motto: '', facts: '', author: '', lift: 0 });

async function made(): Promise<{ rec: SharedRecord; pin: string; keys: Record<string, string> }> {
  const c = blankCountry();
  c.cities.push(city('a', 'Alpha'));
  c.capital = 'a';
  const r = await create({ country: c, islands: { a: 'ISLAND-A' } }, tools);
  return { rec: r.save!, pin: r.body.pin as string, keys: r.body.keys as Record<string, string> };
}

describe('shared country', () => {
  it('keeps no secrets or towns in what it sends', async () => {
    const { rec } = await made();
    const got = await respond(rec, { action: 'get' }, tools);
    expect(got.body.codes).toEqual({ a: 'ISLAND-A' });
    expect(JSON.stringify(got.body)).not.toContain('h(');
    expect((got.body.country as { cities: { town: string }[] }).cities[0]!.town).toBe('');
    // Only what the player lacks.
    expect((await respond(rec, { action: 'get', have: { a: 1 } }, tools)).body.codes).toEqual({});
  });

  it('lets anyone add a city, and only its maker or the admin change it', async () => {
    const { rec, pin } = await made();
    const add = await respond(rec, { action: 'addCity', city: city('b', 'Beta'), island: 'ISLAND-B' }, tools);
    const rec2 = add.save!;
    expect(rec2.country.cities.map((c) => c.name)).toEqual(['Alpha', 'Beta']);
    const key = add.body.key as string;
    expect((await respond(rec2, { action: 'updateCity', id: 'b', key: 'wrong', city: { name: 'Hacked' } }, tools)).status).toBe(403);
    const ok = await respond(rec2, { action: 'updateCity', id: 'b', key, city: { name: 'Bravo' }, island: 'ISLAND-B2' }, tools);
    expect(ok.save!.country.cities[1]!.name).toBe('Bravo');
    expect(ok.save!.vers.b).toBe(2);
    expect((await respond(rec2, { action: 'updateCity', id: 'b', pin, city: { name: 'By admin' } }, tools)).status).toBe(200);
  });

  it('applies the admin’s order, lifts and removals, keeping cities added meanwhile', async () => {
    const { rec, pin } = await made();
    let r = (await respond(rec, { action: 'addCity', city: city('b', 'Beta'), island: 'B' }, tools)).save!;
    const adminView = structuredClone(r.country);
    r = (await respond(r, { action: 'addCity', city: city('c', 'Gamma'), island: 'C' }, tools)).save!;
    adminView.name = 'Newland';
    adminView.cities = [{ ...adminView.cities[1]!, lift: 1, name: 'ignored' }, adminView.cities[0]!];
    expect((await respond(r, { action: 'admin', pin: 'nope', country: adminView }, tools)).status).toBe(403);
    const out = (await respond(r, { action: 'admin', pin, country: adminView, order: ['b', 'a'], removed: ['a'] }, tools)).save!;
    expect(out.country.name).toBe('Newland');
    expect(out.country.cities.map((c) => [c.name, c.lift])).toEqual([['Beta', 1], ['Gamma', 0]]);
    expect(out.codes.a).toBeUndefined();
    expect(out.country.capital).toBe('b');
  });

  it('round-trips a city file and refuses a country file', () => {
    const back = readCityFile(JSON.stringify(cityFile('Land', city('z', 'Zed'), { id: 't-z', name: 'Zed', code: 'CODE' })));
    expect(back.city.name).toBe('Zed');
    expect(back.island.code).toBe('CODE');
    expect(() => readCityFile(JSON.stringify({ kind: 'country-builder' }))).toThrow(/country file/);
  });
});
