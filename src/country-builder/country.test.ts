import { describe, expect, it } from 'vitest';
import { blankCountry, cleanCountry, countryFile, daysUntil, holidaysToday, readCountryFile } from './country';

describe('country', () => {
  it('cleans junk into a whole country', () => {
    const c = cleanCountry({ name: 5, flag: { colors: ['red', '#112233'], pattern: 'zigzag', picture: 'javascript:x' }, cities: [{ name: 'A', at: [1, 2, 3] }], holidays: [{ name: 'H', date: '7-4', city: 'nope' }] });
    expect(c.name).toBe('My Country');
    expect(c.flag.colors[1]).toBe('#112233');
    expect(c.flag.pattern).toBe('across');
    expect(c.flag.picture).toBe('');
    expect(c.cities[0]!.at).toEqual([1, 2, 3]);
    expect(c.holidays[0]!.date).toBe('');
    expect(c.holidays[0]!.city).toBe('');
  });

  it('counts days to the next holiday, across the new year', () => {
    const now = new Date(2026, 11, 30);
    expect(daysUntil('12-30', now)).toBe(0);
    expect(daysUntil('01-01', now)).toBe(2);
    expect(daysUntil('', now)).toBe(Infinity);
  });

  it('finds today’s holidays', () => {
    const c = blankCountry();
    c.holidays.push({ id: 'a', name: 'Founding Day', date: '11-29', city: '', about: '' });
    expect(holidaysToday(c, new Date(2026, 10, 29)).map((h) => h.name)).toEqual(['Founding Day']);
  });

  it('round-trips a country file and refuses other files', () => {
    const c = blankCountry();
    c.cities.push({ id: 'x1', name: 'Crownhold', town: 't1', at: [10, 2, 12], mayor: '', founded: '', motto: '', facts: '', author: '', lift: 0 });
    c.capital = 'x1';
    const back = readCountryFile(JSON.stringify(countryFile(c, [{ id: 't1', name: 'Main', code: 'abc' }])));
    expect(back.country.capital).toBe('x1');
    expect(back.islands).toEqual([{ id: 't1', name: 'Main', code: 'abc' }]);
    expect(() => readCountryFile('{"littleCity":5}')).toThrow();
  });
});
