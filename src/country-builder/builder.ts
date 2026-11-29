// Country Builder, on top of Little City: the player's country. Adds
//  - a badge under the menu button with the country's flag and name,
//  - a "My country" sheet: the country's facts and flag, its cities, its
//    holidays, and saving the whole country (download, or send to Gmail),
//  - a sign with each city's name over the island it stands on,
//  - a party with confetti on a holiday's day (or when asked).
// It keeps to the game's own look (ui.css: lc-card, lc-pop, lc-text-btn).

import { CELL_H } from '@/core/grid';
import type { TownView } from '@/render/api';
import { el, iconButton } from '@/ui/dom';
import './builder.css';
import {
  blankCountry,
  cleanCountry,
  countryFile,
  dateText,
  daysUntil,
  fileNameOf,
  holidaysToday,
  loadCountry,
  newId,
  PATTERNS,
  readCountryFile,
  saveCountry,
  SYMBOLS,
  whereText,
  type City,
  type Country,
  type FlagPattern,
  type Holiday,
  type IslandOut,
} from './country';
import { drawFlag, flagCanvas, paintFlag, shrinkPicture } from './flag';

export interface CountryHost {
  storage(): Storage | null;
  /** The My towns id of the island on screen (null: not a kept town yet). */
  currentTown(): string | null;
  /** Every kept island, with its share code, after saving the one on screen. */
  islands(): Promise<IslandOut[]>;
  /** The point in the middle of the view, [x, level, z]. */
  viewTarget(): [number, number, number];
  /** Opens the city's island if need be and looks at it; a reason if it cannot. */
  goTo(city: City): string | null;
  /** Puts islands from a country file into My towns; old id → new id. */
  importIslands(islands: IslandOut[]): Promise<Record<string, string>>;
  toast(text: string): void;
  /** The country changed (its main colour goes onto the town's flags). */
  changed(c: Country): void;
}

export interface CountryBuilder {
  readonly els: HTMLElement[];
  country(): Country;
  open(tab?: Tab): void;
  close(): void;
  readonly isOpen: boolean;
  /** Once per frame: moves the city signs with the camera. */
  frame(): void;
}

type Tab = 'country' | 'cities' | 'holidays' | 'save';
const TABS: [Tab, string][] = [
  ['country', 'Country'],
  ['cities', 'Cities'],
  ['holidays', 'Holidays'],
  ['save', 'Save'],
];

export function createCountryBuilder(host: CountryHost, view: TownView): CountryBuilder {
  let country: Country = loadCountry(host.storage()) ?? blankCountry();
  let version = 0;
  let saveTimer = 0;
  const changed = (now = false): void => {
    version++;
    clearTimeout(saveTimer);
    const write = (): void => {
      if (!saveCountry(host.storage(), country)) host.toast('Your country could not be saved in this browser. Download it from the Save tab.');
    };
    if (now) write();
    else saveTimer = window.setTimeout(write, 300);
    badgeUpdate();
    host.changed(country);
  };

  // ── badge ─────────────────────────────────────────────────────────────
  const badgeFlag = flagCanvas(30, 20, country.flag);
  const badgeName = el('span', { class: 'cb-badge-name' });
  const badge = el('button', { class: 'lc-card cb-badge', attrs: { type: 'button', 'data-ui': 'country', title: 'My country' }, on: { click: () => api.open() } }, [badgeFlag, badgeName]);
  const badgeUpdate = (): void => {
    paintFlag(badgeFlag, 30, 20, country.flag);
    badgeName.textContent = country.name;
  };

  // ── sheet ─────────────────────────────────────────────────────────────
  let tab: Tab = 'country';
  const body = el('div', { class: 'cb-body' });
  const tabBar = el('div', { class: 'cb-tabs', attrs: { role: 'tablist' } });
  const close = iconButton('close', 'Close', { class: 'lc-round lc-towns-close', on: { click: () => api.close() } });
  const headFlag = flagCanvas(36, 24, country.flag);
  const headName = el('h2');
  const panel = el('div', { class: 'lc-pop lc-towns cb-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'My country' } }, [
    el('div', { class: 'lc-towns-head' }, [el('div', { class: 'cb-head' }, [headFlag, el('div', {}, [headName, el('small', { text: 'Your country: its facts, cities and holidays.' })])]), close]),
    tabBar,
    body,
  ]);
  const back = el('div', { class: 'lc-towns-back', attrs: { hidden: '', 'data-ui': 'country-sheet' } }, [panel]);
  back.addEventListener('pointerdown', (e) => {
    if (e.target === back) api.close();
  });
  back.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') api.close();
  });
  back.addEventListener('keyup', (e) => e.stopPropagation());

  const headUpdate = (): void => {
    paintFlag(headFlag, 36, 24, country.flag);
    headName.textContent = country.name;
  };

  /** A labelled text field bound to a getter and setter. */
  const field = (label: string, get: () => string, set: (v: string) => void, opts: { area?: boolean; max?: number; type?: string; wide?: boolean; placeholder?: string } = {}): HTMLElement => {
    const input = opts.area
      ? el('textarea', { class: 'cb-input', attrs: { rows: '3', maxlength: String(opts.max ?? 1200), placeholder: opts.placeholder ?? '' } })
      : el('input', { class: 'cb-input', attrs: { type: opts.type ?? 'text', maxlength: String(opts.max ?? 60), placeholder: opts.placeholder ?? '', spellcheck: 'false' } });
    input.value = get();
    input.addEventListener('input', () => {
      set(input.value);
      changed();
      headUpdate();
    });
    return el('label', { class: `cb-field${opts.wide || opts.area ? ' cb-wide' : ''}` }, [el('span', { text: label }), input]);
  };
  const select = (label: string, options: [string, string][], get: () => string, set: (v: string) => void): HTMLElement => {
    const s = el('select', { class: 'cb-input' });
    for (const [v, text] of options) s.append(el('option', { text, attrs: { value: v } }));
    s.value = get();
    s.addEventListener('change', () => {
      set(s.value);
      changed();
      show(tab);
    });
    return el('label', { class: 'cb-field' }, [el('span', { text: label }), s]);
  };
  const button = (text: string, click: () => void, primary = false): HTMLButtonElement =>
    el('button', { class: `lc-text-btn${primary ? ' lc-primary' : ''}`, text, attrs: { type: 'button' }, on: { click } });

  // Country tab
  const countryTab = (): HTMLElement[] => {
    const big = flagCanvas(180, 120, country.flag, 'cb-flag cb-flag-big');
    const colors = el('div', { class: 'cb-colors' });
    country.flag.colors.forEach((c, i) => {
      const input = el('input', { class: 'cb-color', attrs: { type: 'color', value: c, 'aria-label': `Flag colour ${i + 1}` } });
      input.addEventListener('input', () => {
        country.flag.colors[i] = input.value;
        paintFlag(big, 180, 120, country.flag);
        changed();
        headUpdate();
      });
      colors.append(input);
    });
    const file = el('input', { attrs: { type: 'file', accept: 'image/*', hidden: '' } });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        country.flag.picture = await shrinkPicture(f);
        changed();
        show('country');
      } catch (e) {
        host.toast((e as Error).message);
      }
    });
    const flagBox = el('div', { class: 'cb-flagbox' }, [
      big,
      el('div', { class: 'cb-flagtools' }, [
        select('Pattern', Object.entries(PATTERNS) as [FlagPattern, string][], () => country.flag.pattern, (v) => (country.flag.pattern = v as FlagPattern)),
        el('label', { class: 'cb-field' }, [el('span', { text: 'Colours (the first goes on your town’s flags)' }), colors]),
        select('Symbol', SYMBOLS.map((s) => [s, s || 'None']), () => country.flag.symbol, (v) => (country.flag.symbol = v)),
        el('div', { class: 'cb-row' }, [
          button(country.flag.picture ? 'Change picture' : 'Use a picture', () => file.click()),
          country.flag.picture ? button('Remove picture', () => ((country.flag.picture = ''), changed(), show('country'))) : null,
          file,
        ]),
      ]),
    ]);
    return [
      flagBox,
      el('div', { class: 'cb-grid' }, [
        field('Country name', () => country.name, (v) => (country.name = v.trim() || 'My Country')),
        field('Motto', () => country.motto, (v) => (country.motto = v), { max: 120 }),
        field('Leader’s title', () => country.leaderTitle, (v) => (country.leaderTitle = v), { placeholder: 'King, Queen, President…' }),
        field('Leader', () => country.leader, (v) => (country.leader = v)),
        select('Capital city', [['', country.cities.length ? 'None yet' : 'Add a city first'], ...country.cities.map((c): [string, string] => [c.id, c.name])], () => country.capital, (v) => (country.capital = v)),
        field('Founded', () => country.founded, (v) => (country.founded = v), { placeholder: 'A date or a year' }),
        field('Language', () => country.language, (v) => (country.language = v)),
        field('Money', () => country.currency, (v) => (country.currency = v), { placeholder: 'Name of the coins' }),
        field('National animal', () => country.animal, (v) => (country.animal = v)),
        field('Anthem', () => country.anthem, (v) => (country.anthem = v), { max: 120 }),
        field('Fun facts', () => country.facts, (v) => (country.facts = v), { area: true, max: 2000 }),
      ]),
    ];
  };

  // Cities tab
  let islandNames: Record<string, string> = {};
  const citiesTab = (): HTMLElement[] => {
    const here = host.currentTown();
    const add = button('Add a city in the middle of the screen', () => {
      const town = host.currentTown();
      if (!town) return host.toast('Build something on this island first, so it is kept in My towns.');
      const city: City = { id: newId(), name: `New city ${country.cities.length + 1}`, town, at: host.viewTarget(), mayor: '', founded: '', motto: '', facts: '' };
      country.cities.push(city);
      if (!country.capital) country.capital = city.id;
      changed();
      show('cities');
      (body.querySelector(`[data-city="${city.id}"] input`) as HTMLInputElement | null)?.select();
    }, true);
    const cards = country.cities.map((city) => {
      const node = el('div', { class: 'cb-card', attrs: { 'data-city': city.id } });
      const name = el('input', { class: 'cb-input cb-name', attrs: { type: 'text', maxlength: '60', value: city.name, 'aria-label': 'City name' } });
      name.addEventListener('input', () => {
        city.name = name.value.trim() || 'New city';
        changed();
      });
      const where = city.town === here ? 'On this island' : `On ${islandNames[city.town] ?? 'another island'}`;
      const isCapital = country.capital === city.id;
      node.append(
        el('div', { class: 'cb-card-head' }, [name, el('span', { class: isCapital ? 'lc-town-tag' : 'cb-muted', text: isCapital ? '★ Capital' : where })]),
        el('div', { class: 'cb-row' }, [
          button('Go there', () => {
            const why = host.goTo(city);
            if (why) host.toast(why);
            else api.close();
          }),
          button('Move to middle of screen', () => {
            const town = host.currentTown();
            if (!town) return host.toast('Build something on this island first.');
            city.town = town;
            city.at = host.viewTarget();
            changed();
            show('cities');
          }),
          isCapital ? null : button('Make capital', () => ((country.capital = city.id), changed(), show('cities'))),
          button('Delete', () => {
            node.append(
              el('div', { class: 'lc-town-ask' }, [
                el('p', { text: `Delete ${city.name}?` }),
                el('small', { text: 'The buildings stay. Only the name and facts go.' }),
                el('div', { class: 'lc-confirm-buttons' }, [
                  button('Delete', () => {
                    country.cities = country.cities.filter((c) => c !== city);
                    if (country.capital === city.id) country.capital = '';
                    for (const h of country.holidays) if (h.city === city.id) h.city = '';
                    changed();
                    show('cities');
                  }, true),
                  button('Keep it', () => node.querySelector('.lc-town-ask')?.remove()),
                ]),
              ]),
            );
          }),
        ]),
        el('div', { class: 'cb-grid' }, [
          field('Mayor', () => city.mayor, (v) => (city.mayor = v)),
          field('Founded', () => city.founded, (v) => (city.founded = v)),
          field('Motto', () => city.motto, (v) => (city.motto = v), { max: 120, wide: true }),
          field('Facts', () => city.facts, (v) => (city.facts = v), { area: true }),
        ]),
      );
      return node;
    });
    return [
      el('p', { class: 'cb-note', text: 'A city is a named place on one of your islands. Build a few houses, look at them, then add a city there. A country can have many cities, close together or on other islands.' }),
      el('div', { class: 'cb-row' }, [add]),
      ...(cards.length ? cards : [el('p', { class: 'cb-empty', text: 'No cities yet.' })]),
    ];
  };

  // Holidays tab
  let party: (h: Holiday) => void = () => {};
  const holidaysTab = (): HTMLElement[] => {
    const list = [...country.holidays].sort((a, b) => daysUntil(a.date) - daysUntil(b.date));
    const year = new Date().getFullYear();
    const cards = list.map((h) => {
      const node = el('div', { class: 'cb-card' });
      const date = el('input', { class: 'cb-input', attrs: { type: 'date', 'aria-label': 'Date', value: h.date ? `${year}-${h.date}` : '' } });
      date.addEventListener('change', () => {
        h.date = date.value ? date.value.slice(5) : '';
        changed();
        show('holidays');
      });
      const name = el('input', { class: 'cb-input cb-name', attrs: { type: 'text', maxlength: '60', value: h.name, 'aria-label': 'Holiday name' } });
      name.addEventListener('input', () => {
        h.name = name.value.trim() || 'Holiday';
        changed();
      });
      const d = daysUntil(h.date);
      node.append(
        el('div', { class: 'cb-card-head' }, [name, el('span', { class: d === 0 ? 'lc-town-tag' : 'cb-muted', text: d === 0 ? 'Today!' : d === Infinity ? 'Pick a date' : `${dateText(h.date)} · in ${d} day${d === 1 ? '' : 's'}` })]),
        el('div', { class: 'cb-grid' }, [
          el('label', { class: 'cb-field' }, [el('span', { text: 'Date (any year)' }), date]),
          select('Where', [['', `All of ${country.name}`], ...country.cities.map((c): [string, string] => [c.id, c.name])], () => h.city, (v) => (h.city = v)),
          field('What people do', () => h.about, (v) => (h.about = v), { max: 300, wide: true, placeholder: 'Parades, feasts, fireworks…' }),
        ]),
        el('div', { class: 'cb-row' }, [
          button('Celebrate now', () => (api.close(), party(h)), true),
          button('Delete', () => {
            country.holidays = country.holidays.filter((x) => x !== h);
            changed();
            show('holidays');
          }),
        ]),
      );
      return node;
    });
    return [
      el('p', { class: 'cb-note', text: 'On a holiday’s day the game throws a party when it opens.' }),
      el('div', { class: 'cb-row' }, [
        button('Add a holiday', () => {
          country.holidays.push({ id: newId(), name: 'New holiday', date: '', city: '', about: '' });
          changed();
          show('holidays');
        }, true),
      ]),
      ...(cards.length ? cards : [el('p', { class: 'cb-empty', text: 'No holidays yet.' })]),
    ];
  };

  // Save tab
  const fileIn = el('input', { attrs: { type: 'file', accept: '.json,application/json', hidden: '' } });
  const pack = async (): Promise<File> => {
    const all = await host.islands();
    const wanted = new Set(country.cities.map((c) => c.town));
    const here = host.currentTown();
    if (here) wanted.add(here);
    const text = JSON.stringify(countryFile(country, all.filter((i) => wanted.has(i.id))), null, 1);
    return new File([text], fileNameOf(country), { type: 'application/json' });
  };
  const saveFile = (f: File): void => {
    const a = el('a', { attrs: { href: URL.createObjectURL(f), download: f.name } });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const sendToGmail = async (): Promise<void> => {
    const f = await pack();
    // A phone or a Chromebook can hand the file straight to Gmail through the share sheet.
    if (navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: `${country.name} (Country Builder)`, text: `My country ${country.name}. Open it in Country Builder: My country, Save, Open a country file.` });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    // Elsewhere Gmail cannot be handed a file from a web page: the file is saved, and a new email opened to attach it to.
    saveFile(f);
    const subject = encodeURIComponent(`${country.name}: my Country Builder country`);
    const text = encodeURIComponent(`Attach the file ${f.name} from your Downloads folder, then send this to yourself.\n\nTo open it again: Country Builder, My country, Save, Open a country file.`);
    window.open(`https://mail.google.com/mail/?view=cm&fs=1&su=${subject}&body=${text}`, '_blank', 'noopener');
    host.toast(`Saved ${f.name}. Attach it to the email that opened.`);
  };
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    try {
      const read = readCountryFile(await f.text());
      const ask = el('div', { class: 'cb-card cb-ask' }, [
        el('p', { text: `Open ${read.country.name}? It takes the place of ${country.name} here. Its ${read.islands.length} island${read.islands.length === 1 ? '' : 's'} go into My towns.` }),
        el('div', { class: 'lc-confirm-buttons' }, [
          button('Open it', async () => {
            const ids = await host.importIslands(read.islands);
            for (const c of read.country.cities) c.town = ids[c.town] ?? c.town;
            country = cleanCountry(read.country);
            changed(true);
            headUpdate();
            host.toast(`${country.name} is your country now.`);
            show('country');
          }, true),
          button('Cancel', () => ask.remove()),
        ]),
      ]);
      body.prepend(ask);
    } catch (e) {
      host.toast((e as Error).message);
    }
  });
  const saveTab = (): HTMLElement[] => [
    el('p', { class: 'cb-note', text: `Saving keeps everything about ${country.name}: its facts, flag, holidays, cities, and the islands they stand on. Your country is also kept in this browser by itself.` }),
    el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Download' }),
      el('p', { class: 'cb-muted', text: 'A .json file you can keep, put in Google Drive, or send to a friend.' }),
      el('div', { class: 'cb-row' }, [button('Download country file', async () => saveFile(await pack()), true)]),
    ]),
    el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Send to my Gmail' }),
      el('p', { class: 'cb-muted', text: 'On a phone or Chromebook this opens the share sheet: choose Gmail. On a computer it saves the file and opens a new Gmail message to attach it to.' }),
      el('div', { class: 'cb-row' }, [button('Send to Gmail', () => void sendToGmail(), true)]),
    ]),
    el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Open a country file' }),
      el('p', { class: 'cb-muted', text: 'Brings back a country you saved, on this or another computer.' }),
      el('div', { class: 'cb-row' }, [button('Open a country file', () => fileIn.click()), fileIn]),
    ]),

    el('p', { class: 'cb-muted', html: 'Country Builder is built on <a href="https://littlecity.io/" target="_blank" rel="noopener">Little City</a> by Derek Yao (MIT license).' }),
  ];

  const show = (next: Tab): void => {
    tab = next;
    tabBar.replaceChildren(
      ...TABS.map(([id, text]) =>
        el('button', { class: `lc-text-btn cb-tab${id === tab ? ' lc-primary' : ''}`, text, attrs: { type: 'button', role: 'tab', 'aria-selected': String(id === tab) }, on: { click: () => show(id) } }),
      ),
    );
    const scroll = body.scrollTop;
    body.replaceChildren(...{ country: countryTab, cities: citiesTab, holidays: holidaysTab, save: saveTab }[tab]());
    body.scrollTop = scroll;
    headUpdate();
  };

  // ── city signs ────────────────────────────────────────────────────────
  const signs = el('div', { class: 'cb-signs', attrs: { 'aria-hidden': 'true' } });
  let signKey = '';
  const signFlag = document.createElement('canvas');
  let signFlagUrl = '';
  let signFlagFor = -1;
  const placeSigns = (): void => {
    const town = host.currentTown();
    const cam = view.getCamera();
    const w = view.canvas.clientWidth, h = view.canvas.clientHeight;
    const key = `${version}:${town}:${cam.yaw}:${cam.pitch}:${cam.zoom}:${cam.target.join(',')}:${w}x${h}`;
    if (key === signKey) return;
    signKey = key;
    if (signFlagFor !== version) {
      signFlagFor = version;
      signFlag.width = 36;
      signFlag.height = 24;
      const g = signFlag.getContext('2d');
      if (g) drawFlag(g, 36, 24, country.flag, () => ((signFlagFor = -1), (signKey = '')));
      signFlagUrl = signFlag.toDataURL();
    }
    const here = country.cities.filter((c) => c.town === town);
    signs.replaceChildren(
      ...here.flatMap((c) => {
        const [x, y] = view.worldToScreen([c.at[0], c.at[1] * CELL_H + 1.4, c.at[2]]);
        if (x < -80 || y < -40 || x > w + 80 || y > h + 40) return [];
        const sign = el('button', { class: `lc-card cb-sign${country.capital === c.id ? ' cb-capital' : ''}`, attrs: { type: 'button', title: `${c.name}: open its facts` }, on: { click: () => api.open('cities') } }, [
          el('img', { attrs: { src: signFlagUrl, alt: '' } }),
          el('span', { text: (country.capital === c.id ? '★ ' : '') + c.name }),
        ]);
        sign.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
        return [sign];
      }),
    );
  };

  // ── holiday party ─────────────────────────────────────────────────────
  const banner = el('div', { class: 'lc-card cb-banner', attrs: { hidden: '', role: 'status' } });
  const confetti = el('div', { class: 'cb-confetti', attrs: { 'aria-hidden': 'true' } });
  let partyEnd = 0;
  party = (h: Holiday): void => {
    banner.replaceChildren(el('strong', { text: `${daysUntil(h.date) === 0 ? 'Today is' : 'Celebrating'} ${h.name} in ${whereText(country, h)}!` }), ...(h.about ? [el('span', { text: h.about })] : []));
    banner.removeAttribute('hidden');
    const city = country.cities.find((c) => c.id === h.city) ?? country.cities.find((c) => c.id === country.capital);
    if (city && city.town === host.currentTown()) host.goTo(city);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const colors = [...country.flag.colors, '#ffd96e'];
      confetti.replaceChildren(
        ...Array.from({ length: 70 }, (_, i) => {
          const bit = el('i');
          bit.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 3).toFixed(2)}s;animation-duration:${(3 + Math.random() * 3).toFixed(2)}s;--sway:${(Math.random() * 120 - 60).toFixed(0)}px`;
          return bit;
        }),
      );
    }
    clearTimeout(partyEnd);
    partyEnd = window.setTimeout(() => {
      banner.setAttribute('hidden', '');
      confetti.replaceChildren();
    }, 12_000);
  };
  const checkToday = (): void => {
    const today = holidaysToday(country);
    const seenKey = `country-builder.party.${new Date().toDateString()}`;
    try {
      if (!today.length || sessionStorage.getItem(seenKey)) return;
      sessionStorage.setItem(seenKey, '1');
    } catch {
      // no session storage: the party may come again on a reload, which is fine
    }
    party(today[0]!);
  };
  setTimeout(checkToday, 2500);
  setInterval(checkToday, 60_000);

  badgeUpdate();
  host.changed(country);

  const api: CountryBuilder = {
    els: [signs, badge, banner, confetti, back],
    country: () => country,
    get isOpen() {
      return !back.hasAttribute('hidden');
    },
    open(next) {
      back.removeAttribute('hidden');
      void host.islands().then((all) => {
        islandNames = Object.fromEntries(all.map((i) => [i.id, i.name]));
        if (api.isOpen && tab === 'cities') show('cities');
      });
      show(next ?? tab);
      close.focus();
    },
    close() {
      back.setAttribute('hidden', '');
      signKey = '';
    },
    frame: placeSigns,
  };
  return api;
}
