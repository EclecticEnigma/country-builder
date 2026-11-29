// Country Builder, on top of Little City: the player's country. Adds
//  - a badge under the menu button with the country's flag and name,
//  - a "My country" sheet: the country's facts and flag, its cities, its
//    holidays, and saving the whole country (download a file, open it again),
//  - a sign with each city's name over the island it stands on,
//  - a party with confetti on a holiday's day (or when asked).
// It keeps to the game's own look (ui.css: lc-card, lc-pop, lc-text-btn).

import { CELL_H } from '@/core/grid';
import type { TownView } from '@/render/api';
import { el, iconButton } from '@/ui/dom';
import { icon } from '@/ui/icons';
import './builder.css';
import { createCountryGallery } from './gallery';
import { call, fingerprint, loadLink, saveLink, type Link } from './online';
import { cleanJoinCode } from './shared';
import {
  blankCountry,
  cityFile,
  cityFileName,
  cleanCountry,
  countryFile,
  dateText,
  daysUntil,
  fileNameOf,
  holidaysToday,
  loadCountry,
  newId,
  PATTERNS,
  readCityFile,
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
  /** Every kept island, with its share code and picture, after saving the one on screen. */
  islands(): Promise<(IslandOut & { thumb?: string })[]>;
  /** Grows a new city on a new island of its own; its My towns id once grown (null: not kept). */
  newCity(): Promise<string | null>;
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
  /** Once per frame: moves the city signs with the camera, and draws the country view while it is open. */
  frame(now: number): void;
  /** The country view is open (the game's own town need not be drawn). */
  readonly viewing: boolean;
  openView(): void;
}

type Tab = 'country' | 'cities' | 'holidays' | 'online' | 'save';
const TABS: [Tab, string][] = [
  ['country', 'Country'],
  ['cities', 'Cities'],
  ['holidays', 'Holidays'],
  ['online', 'Online'],
  ['save', 'Save'],
];

export function createCountryBuilder(host: CountryHost, view: TownView): CountryBuilder {
  let country: Country = loadCountry(host.storage()) ?? blankCountry();
  let version = 0;
  let saveTimer = 0;
  // Sharing online (online.ts): the link, the islands of other players' cities, and what waits to be sent.
  let link: Link | null = loadLink(host.storage());
  const remote: Record<string, string> = {};
  const touched = new Set<string>();
  const removed = new Set<string>();
  let pulling = false;
  let pushTimer = 0;
  const isAdmin = (): boolean => !link || !!link.pin;
  const mine = (c: City): boolean => isAdmin() || !!link?.keys[c.id];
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
    if (link && !pulling) schedulePush();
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

  // Cities tab: every city is an island tile of its own.
  let islandNames: Record<string, string> = {};
  let islandThumbs: Record<string, string> = {};
  let growing = false;
  const addCity = (town: string): City => {
    const city: City = { id: newId(), name: `New city ${country.cities.length + 1}`, town, at: host.viewTarget(), mayor: '', founded: '', motto: '', facts: '', author: '', lift: 0 };
    country.cities.push(city);
    if (!country.capital) country.capital = city.id;
    changed();
    if (link) void shareCity(city);
    return city;
  };
  const focusCity = (city: City): void => {
    api.open('cities');
    const input = body.querySelector(`[data-city="${city.id}"] input`) as HTMLInputElement | null;
    input?.scrollIntoView({ block: 'center' });
    input?.select();
  };
  const citiesTab = (): HTMLElement[] => {
    const here = host.currentTown();
    const hereIsCity = !!here && country.cities.some((c) => c.town === here);
    const grow = button(growing ? 'Growing a new city…' : 'Add a new city', async () => {
      if (growing) return;
      growing = true;
      api.close();
      host.toast('A new city is growing on its own island.');
      const town = await host.newCity();
      growing = false;
      if (!town) return host.toast('The new city could not be kept. Build something on it, then use "Make this island a city".');
      const city = addCity(town);
      host.toast(`${city.name} is ready. Give it a name in My country.`);
      focusCity(city);
    }, true);
    if (growing) grow.disabled = true;
    const claim =
      here && !hereIsCity
        ? button('Make this island a city', () => {
            focusCity(addCity(here));
          })
        : null;
    const cards = country.cities.map((city) => {
      const node = el('div', { class: 'cb-card cb-city', attrs: { 'data-city': city.id } });
      const name = el('input', { class: 'cb-input cb-name', attrs: { type: 'text', maxlength: '60', value: city.name, 'aria-label': 'City name' } });
      name.addEventListener('input', () => {
        city.name = name.value.trim() || 'New city';
        touched.add(city.id);
        changed();
      });
      const onScreen = city.town === here;
      const isCapital = country.capital === city.id;
      const goThere = (): void => {
        const why = city.town ? host.goTo(city) : `${city.name} was built on another computer. See it in the country view.`;
        if (why) host.toast(why);
        else api.close();
      };
      const thumb = islandThumbs[city.town];
      const pic = el('button', { class: 'cb-tile', attrs: { type: 'button', 'aria-label': `Go to ${city.name}` }, on: { click: goThere } });
      if (thumb) pic.append(el('img', { attrs: { src: thumb, alt: '', draggable: 'false' } }));
      else pic.innerHTML = icon('island');
      node.append(
        pic,
        el('div', { class: 'cb-city-main' }, [
          el('div', { class: 'cb-card-head' }, [
            name,
            el('span', { class: isCapital ? 'lc-town-tag' : 'cb-muted', text: isCapital ? '★ Capital' : onScreen ? 'On screen now' : (islandNames[city.town] ?? '') }),
          ]),
          el('div', { class: 'cb-row' }, [
            onScreen || !city.town ? null : button('Go there', goThere),
            onScreen
              ? button('Move its sign here', () => {
                  city.at = host.viewTarget();
                  touched.add(city.id);
                  changed();
                  host.toast(`${city.name}’s sign moved to the middle of the screen.`);
                })
              : null,
            isCapital || !isAdmin() ? null : button('Make capital', () => ((country.capital = city.id), changed(), show('cities'))),
            !isAdmin() ? null : button('Delete', () => {
              node.append(
                el('div', { class: 'lc-town-ask' }, [
                  el('p', { text: `Delete ${city.name}?` }),
                  el('small', { text: 'Its island stays in My towns. Only the city’s name and facts go.' }),
                  el('div', { class: 'lc-confirm-buttons' }, [
                    button('Delete', () => {
                      country.cities = country.cities.filter((c) => c !== city);
                      if (link) removed.add(city.id);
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
            field('Mayor', () => city.mayor, (v) => ((city.mayor = v), touched.add(city.id))),
            field('Made by', () => city.author, (v) => ((city.author = v), touched.add(city.id)), { placeholder: 'Who built it' }),
            field('Founded', () => city.founded, (v) => ((city.founded = v), touched.add(city.id))),
            field('Motto', () => city.motto, (v) => ((city.motto = v), touched.add(city.id)), { max: 120 }),
            field('Facts', () => city.facts, (v) => ((city.facts = v), touched.add(city.id)), { area: true }),
          ]),
        ]),
      );
      // Another player's city: theirs to change.
      if (!mine(city)) for (const i of node.querySelectorAll<HTMLInputElement>('input, textarea')) i.disabled = true;
      return node;
    });
    return [
      el('p', { class: 'cb-note', text: 'Every city is an island tile of its own, so your country grows one tile at a time. Add a new city to grow one, or turn the island on screen into a city.' }),
      el('div', { class: 'cb-row' }, [grow, claim, button('See the country view', () => api.openView())]),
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
          el('button', { class: 'lc-text-btn lc-primary cb-free', text: 'Celebrate now', attrs: { type: 'button' }, on: { click: () => (api.close(), party(h)) } }),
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
    const text = JSON.stringify(countryFile(country, all.filter((i) => wanted.has(i.id)).map(({ id, name, code }) => ({ id, name, code }))), null, 1);
    return new File([text], fileNameOf(country), { type: 'application/json' });
  };
  const saveFile = (f: File): void => {
    const a = el('a', { attrs: { href: URL.createObjectURL(f), download: f.name } });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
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
  // City files: one player's city, carried to the country's keeper without the internet.
  const cityIn = el('input', { attrs: { type: 'file', accept: '.json,application/json', hidden: '' } });
  cityIn.addEventListener('change', async () => {
    const f = cityIn.files?.[0];
    cityIn.value = '';
    if (!f) return;
    try {
      const read = readCityFile(await f.text());
      const ids = await host.importIslands([read.island]);
      const city = { ...read.city, town: ids[read.island.id] ?? '' };
      const at = country.cities.findIndex((c) => c.id === city.id);
      // The same city sent again (built on since): it takes its old place.
      if (at >= 0 && !link) country.cities[at] = { ...city, lift: country.cities[at]!.lift };
      else country.cities.push(city);
      if (!country.capital) country.capital = city.id;
      changed();
      if (link) void shareCity(city);
      host.toast(`${city.name}${city.author ? ` by ${city.author}` : ''} is in ${country.name} now.`);
      show('save');
    } catch (e) {
      host.toast((e as Error).message);
    }
  });
  const sendCity = async (city: City): Promise<void> => {
    const island = (await host.islands()).find((i) => i.id === city.town);
    if (!island) return host.toast(`${city.name}’s island is not on this device.`);
    saveFile(new File([JSON.stringify(cityFile(country.name, city, { id: island.id, name: island.name, code: island.code }))], cityFileName(city), { type: 'application/json' }));
  };
  const cityCard = (): HTMLElement => {
    const own = country.cities.filter((c) => c.town && mine(c));
    const pick = el('select', { class: 'cb-input', attrs: { 'aria-label': 'Which city' } });
    for (const c of own) pick.append(el('option', { text: c.name, attrs: { value: c.id } }));
    return el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Pass cities around (no internet needed)' }),
      el('p', { class: 'cb-muted', text: 'Students open the teacher’s country file, add their city, and send back just their city as a small file. The teacher adds it with “Add a city file”.' }),
      el('div', { class: 'cb-row' }, [
        ...(own.length ? [pick, button('Download city file', () => void sendCity(own.find((c) => c.id === pick.value) ?? own[0]!))] : [el('span', { class: 'cb-muted', text: 'Add a city first to send one.' })]),
      ]),
      el('div', { class: 'cb-row' }, [button('Add a city file', () => cityIn.click()), cityIn]),
    ]);
  };
  const saveTab = (): HTMLElement[] => [
    el('p', { class: 'cb-note', text: `Saving keeps everything about ${country.name}: its facts, flag, holidays, cities, and the islands they stand on. Your country is also kept on this device by itself.` }),
    el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Download' }),
      el('p', { class: 'cb-muted', text: 'Saves a .json file to this device.' }),
      el('div', { class: 'cb-row' }, [button('Download country file', async () => saveFile(await pack()), true)]),
    ]),
    el('div', { class: 'cb-card' }, [
      el('h3', { text: 'Open a country file' }),
      el('p', { class: 'cb-muted', text: 'Brings back a country you saved, on this or another computer.' }),
      el('div', { class: 'cb-row' }, [button('Open a country file', () => fileIn.click()), fileIn]),
    ]),
    cityCard(),
  ];

  // ── sharing online ───────────────────────────────────────────────────
  let lastPoll = 0;
  let onlineNote = '';
  const keepLink = (): void => saveLink(host.storage(), link);
  /** Not while the player types: redrawing the sheet would take the field away from them. */
  const notTyping = (): boolean => !body.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLSelectElement);
  const waiting = (): boolean => pushTimer !== 0 || touched.size > 0 || removed.size > 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the server's reply, read field by field
  const applyServer = (data: any): void => {
    if (!link) return;
    for (const [id, code] of Object.entries(data?.codes ?? {})) {
      if (typeof code !== 'string') continue;
      remote[id] = code;
      if (typeof data.vers?.[id] === 'number') link.vers[id] = data.vers[id];
    }
    if (data?.country) {
      const next = cleanCountry(data.country);
      for (const c of next.cities) c.town = link.towns[c.id] ?? '';
      country = next;
      pulling = true;
      changed(true);
      pulling = false;
      if (api.isOpen && notTyping()) show(tab);
    }
    keepLink();
  };
  /** Sends the islands of this device's cities that changed since they were last sent. */
  const sendIslands = async (): Promise<void> => {
    const l = link;
    if (!l) return;
    const owned = country.cities.filter((c) => c.town && (l.keys[c.id] || l.pin));
    if (!owned.length) return;
    const all = await host.islands();
    for (const c of owned) {
      const island = all.find((i) => i.id === c.town)?.code;
      if (!island || l.sent[c.id] === fingerprint(island)) continue;
      const data = await call({ action: 'updateCity', code: l.code, id: c.id, key: l.keys[c.id] ?? '', pin: l.pin, island });
      l.sent[c.id] = fingerprint(island);
      if (typeof data.vers?.[c.id] === 'number') l.vers[c.id] = data.vers[c.id];
    }
    keepLink();
  };
  const poll = async (): Promise<void> => {
    if (!link || waiting()) return;
    lastPoll = Date.now();
    try {
      await sendIslands();
      const data = await call({ action: 'get', code: link.code, have: link.vers });
      if (!waiting()) applyServer(data);
      onlineNote = '';
    } catch (e) {
      onlineNote = (e as Error).message;
    }
  };
  const push = async (): Promise<void> => {
    pushTimer = 0;
    const l = link;
    if (!l) return;
    const edits = [...touched];
    touched.clear();
    try {
      if (l.pin) {
        const gone = [...removed];
        removed.clear();
        const data = await call({ action: 'admin', code: l.code, pin: l.pin, country, order: country.cities.map((c) => c.id), edits, removed: gone, have: l.vers });
        if (!waiting()) applyServer(data);
      } else {
        for (const id of edits) {
          const c = country.cities.find((x) => x.id === id);
          if (c && l.keys[id]) await call({ action: 'updateCity', code: l.code, id, key: l.keys[id], city: c });
        }
      }
      onlineNote = '';
    } catch (e) {
      onlineNote = (e as Error).message;
      host.toast(onlineNote);
    }
  };
  function schedulePush(): void {
    clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => void push(), 1500);
  }
  /** Puts a city made on this device into the shared country; it gets a key only this device holds. */
  async function shareCity(city: City): Promise<void> {
    const l = link;
    if (!l) return;
    try {
      const island = (await host.islands()).find((i) => i.id === city.town)?.code;
      if (!island) throw new Error('its island is not saved yet.');
      const data = await call({ action: 'addCity', code: l.code, city, island });
      const id = String(data.id);
      l.keys[id] = String(data.key);
      l.towns[id] = city.town;
      l.sent[id] = fingerprint(island);
      applyServer(data);
      host.toast(`${city.name} is in ${country.name} for everyone now.`);
    } catch (e) {
      country.cities = country.cities.filter((c) => c !== city);
      pulling = true;
      changed();
      pulling = false;
      host.toast(`${city.name} could not join the shared country: ${(e as Error).message}`);
    }
  }
  const ask = (text: string, yes: string, run: () => void): void => {
    const card = el('div', { class: 'cb-card cb-ask' }, [el('p', { text }), el('div', { class: 'lc-confirm-buttons' }, [button(yes, () => (card.remove(), run()), true), button('Cancel', () => card.remove())])]);
    body.prepend(card);
    body.scrollTop = 0;
  };
  const onlineTab = (): HTMLElement[] => {
    const l = link;
    if (!l) {
      const joinIn = el('input', { class: 'cb-input cb-code-in', attrs: { type: 'text', maxlength: '8', placeholder: 'ABC234', 'aria-label': 'Join code', autocapitalize: 'characters', spellcheck: 'false' } });
      const join = async (): Promise<void> => {
        const code = cleanJoinCode(joinIn.value);
        if (code.length < 4) return host.toast('Type the join code your teacher gave you.');
        try {
          const data = await call({ action: 'get', code, have: {} });
          ask(`Join ${data?.country?.name ?? 'this country'}? It takes the place of ${country.name} on this device. (Download ${country.name} from Save first to keep it.)`, 'Join', () => {
            link = { code, pin: '', keys: {}, towns: {}, vers: {}, sent: {} };
            applyServer(data);
            host.toast(`You joined ${country.name}. Add your city in the Cities tab.`);
            show('cities');
          });
        } catch (e) {
          host.toast((e as Error).message);
        }
      };
      joinIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void join();
      });
      const share = async (): Promise<void> => {
        try {
          const all = await host.islands();
          const islands: Record<string, string> = {};
          for (const c of country.cities) {
            const code = all.find((i) => i.id === c.town)?.code;
            if (code) islands[c.id] = code;
          }
          const data = await call({ action: 'create', country, islands });
          const next: Link = { code: String(data.code), pin: String(data.pin), keys: data.keys ?? {}, towns: {}, vers: {}, sent: {} };
          for (const c of country.cities) {
            next.towns[c.id] = c.town;
            if (islands[c.id]) next.sent[c.id] = fingerprint(islands[c.id]!);
          }
          link = next;
          applyServer(data);
          show('online');
        } catch (e) {
          host.toast((e as Error).message);
        }
      };
      return [
        el('p', { class: 'cb-note', text: 'Share your country online so the class can add their cities to it. No accounts: everyone types the join code. Only the admin PIN changes the country’s facts, holidays and arrangement, or removes a city.' }),
        el('div', { class: 'cb-card' }, [
          el('h3', { text: 'Share my country' }),
          el('p', { class: 'cb-muted', text: `Puts ${country.name} online. You get a join code for the class and a secret admin PIN for you.` }),
          el('div', { class: 'cb-row' }, [button('Share it online', () => void share(), true)]),
        ]),
        el('div', { class: 'cb-card' }, [
          el('h3', { text: 'Join a country' }),
          el('p', { class: 'cb-muted', text: 'Type the join code your teacher gave you, then add your own city.' }),
          el('div', { class: 'cb-row' }, [joinIn, button('Join', () => void join(), true)]),
        ]),
      ];
    }
    const pinIn = el('input', { class: 'cb-input cb-code-in', attrs: { type: 'text', maxlength: '12', placeholder: 'Admin PIN', 'aria-label': 'Admin PIN', autocapitalize: 'characters', spellcheck: 'false' } });
    const unlock = async (): Promise<void> => {
      const pin = cleanJoinCode(pinIn.value.replace(/-/g, '')) || pinIn.value.trim();
      try {
        await call({ action: 'checkPin', code: l.code, pin });
        l.pin = pin;
        keepLink();
        host.toast('You are the admin on this computer now.');
        show('online');
      } catch (e) {
        host.toast((e as Error).message);
      }
    };
    return [
      el('div', { class: 'cb-card' }, [
        el('h3', { text: `${country.name} is shared online` }),
        el('p', { class: 'cb-code-big', text: l.code }),
        el('p', { class: 'cb-muted', text: 'The class joins with this code: My country → Online → Join a country.' }),
        l.pin
          ? el('p', {}, [el('span', { text: 'Admin PIN: ' }), el('strong', { class: 'cb-pin', text: l.pin }), el('br'), el('small', { class: 'cb-muted', text: 'Keep it secret and write it down: it lets you change the country from another computer.' })])
          : el('p', { class: 'cb-muted', text: 'You are a member: you add cities and change your own. The admin changes the rest.' }),
        onlineNote ? el('p', { class: 'cb-warn', text: onlineNote }) : null,
        el('div', { class: 'cb-row' }, [
          button('Check for changes now', async () => {
            await poll();
            show('online');
            host.toast(onlineNote || 'Up to date.');
          }),
          button('Leave', () =>
            ask(`Leave the shared country? ${country.name} stays on this device as your own copy.${l.pin ? ' Write down the admin PIN first, or you cannot change the shared country again.' : ''}`, 'Leave', () => {
              link = null;
              keepLink();
              show('online');
            }),
          ),
        ]),
      ]),
      ...(l.pin
        ? []
        : [
            el('div', { class: 'cb-card' }, [
              el('h3', { text: 'I am the admin' }),
              el('p', { class: 'cb-muted', text: 'Type the admin PIN to change the country from this computer.' }),
              el('div', { class: 'cb-row' }, [pinIn, button('Unlock', () => void unlock())]),
            ]),
          ]),
    ];
  };
  setInterval(() => {
    if (link && document.visibilityState === 'visible') void poll();
  }, 30_000);
  if (link) setTimeout(() => void poll(), 1500);

  const show = (next: Tab): void => {
    tab = next;
    tabBar.replaceChildren(
      ...TABS.map(([id, text]) =>
        el('button', { class: `lc-text-btn cb-tab${id === tab ? ' lc-primary' : ''}`, text, attrs: { type: 'button', role: 'tab', 'aria-selected': String(id === tab) }, on: { click: () => show(id) } }),
      ),
    );
    const scroll = body.scrollTop;
    body.replaceChildren(...{ country: countryTab, cities: citiesTab, holidays: holidaysTab, online: onlineTab, save: saveTab }[tab]());
    // A member sees the country's facts and holidays but leaves them to the admin.
    if (!isAdmin() && (tab === 'country' || tab === 'holidays')) {
      for (const i of body.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, select, textarea, button:not(.cb-free)')) i.disabled = true;
      body.prepend(el('p', { class: 'cb-note', text: 'Only the country’s admin changes these.' }));
    }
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

  // ── the country view ──────────────────────────────────────────────────
  const gallery = createCountryGallery({
    async cities() {
      if (link && Date.now() - lastPoll > 8000) await poll();
      const codes = Object.fromEntries((await host.islands()).map((i) => [i.id, i.code]));
      return country.cities.map((c) => ({ id: c.id, name: c.name, author: c.author, capital: country.capital === c.id, lift: c.lift, code: (c.town && codes[c.town]) || remote[c.id] || '' }));
    },
    canArrange: isAdmin,
    move(id, to) {
      const at = country.cities.findIndex((c) => c.id === id);
      if (at < 0 || to < 0 || to >= country.cities.length) return;
      const [c] = country.cities.splice(at, 1);
      country.cities.splice(to, 0, c!);
      changed();
    },
    lift(id, lift) {
      const c = country.cities.find((x) => x.id === id);
      if (!c) return;
      c.lift = Math.max(-1, Math.min(1, lift));
      changed();
    },
    goTo(id) {
      const c = country.cities.find((x) => x.id === id);
      if (!c) return 'That city is gone.';
      if (!c.town) return `${c.name} was built on another computer.`;
      return host.goTo(c);
    },
    title: () => country.name,
    flag: () => flagCanvas(36, 24, country.flag),
  });
  const viewButton = el('div', { class: 'lc-card lc-corner lc-corner-left cb-viewbtn' }, [iconButton('island', 'Country view: all the cities', { class: 'lc-round', on: { click: () => api.openView() } })]);

  badgeUpdate();
  host.changed(country);

  const api: CountryBuilder = {
    els: [signs, badge, viewButton, banner, confetti, back, gallery.el],
    get viewing() {
      return gallery.isOpen;
    },
    openView() {
      api.close();
      gallery.open();
    },
    country: () => country,
    get isOpen() {
      return !back.hasAttribute('hidden');
    },
    open(next) {
      back.removeAttribute('hidden');
      void host.islands().then((all) => {
        islandNames = Object.fromEntries(all.map((i) => [i.id, i.name]));
        islandThumbs = Object.fromEntries(all.filter((i) => i.thumb).map((i) => [i.id, i.thumb!]));
        if (api.isOpen && tab === 'cities') show('cities');
      });
      show(next ?? tab);
      close.focus();
    },
    close() {
      back.setAttribute('hidden', '');
      signKey = '';
    },
    frame(now) {
      if (gallery.isOpen) gallery.frame(now);
      else placeSigns();
    },
  };
  return api;
}
