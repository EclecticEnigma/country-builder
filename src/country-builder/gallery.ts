// Country Builder: the country view. The country's cities stand on one line,
// like a gallery of islands, one drawn at a time as a real 3D island (its own
// TownView, with its people about), its sea running into the page's sea. The
// arrows at the edges of the screen go to the city before or after. The
// capital, the country's main city, comes first and stands out. The admin can
// move a city along the line.

import type { LifeRuntime } from '@/life/api';
import { createLife } from '@/life/runtime';
import { applyCalendar } from '@/life/season';
import { createSignals, type TownSignals } from '@/life/signals';
import type { TownView } from '@/render/api';
import { createTownView } from '@/render/index';
import { resolveDressing, resolveShape } from '@/resolve/index';
import { terrainOf } from '@/terrain/terrain';
import { el, iconButton } from '@/ui/dom';
import { icon } from '@/ui/icons';
import { decodeTown } from '@/world/save';

export interface GalleryCity {
  id: string;
  name: string;
  author: string;
  capital: boolean;
  lift: number;
  /** What it is doing now (a capital event), or ''. */
  note: string;
  /** The island's share code; '' while it has not come yet. */
  code: string;
}

export interface GalleryHost {
  /** The cities in line, with their islands' codes as they are now. */
  cities(): Promise<GalleryCity[]>;
  /** May this player arrange the line? */
  canArrange(): boolean;
  /** Moves a city to a place in the line. */
  move(id: string, to: number): void;
  /** Sets how far up (-1) or down (1) a city sits. */
  lift(id: string, lift: number): void;
  /** Opens a city to build on, if it is on this device; a reason if not. */
  goTo(id: string): string | null;
  title(): string;
  /** The country's flag, drawn into a canvas. */
  flag(): HTMLCanvasElement;
}

interface Slot {
  box: HTMLElement;
  canvas: HTMLCanvasElement;
  label: HTMLElement;
  tools: HTMLElement;
  view: TownView | null;
  life: LifeRuntime | null;
  signals: TownSignals | null;
  /** The city and code drawn now. */
  shown: string;
}

const REFRESH_MS = 4000;
/** The sea between the islands: the page of each island's view and the gallery's background alike. */
const SEA = '#a7d1f0';

export function createCountryGallery(host: GalleryHost): { el: HTMLElement; open(): void; close(): void; readonly isOpen: boolean; frame(now: number): void } {
  let page = 0;
  let cities: GalleryCity[] = [];
  let refreshTimer = 0;
  let last = 0;
  let seaMatched = false;
  /** The page as the island's view drew it (grade and grain change it a little): the sea around the islands takes the same colour. */
  const matchSea = (canvas: HTMLCanvasElement): void => {
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!g || canvas.width < 8) return;
    g.drawImage(canvas, 2, 2, 1, 1, 0, 0, 1, 1);
    const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
    if (!a) return;
    seaMatched = true;
    root.style.background = `rgb(${r}, ${gr}, ${b})`;
  };
  // One island at a time, big enough to see everything on it.
  const perPage = (): number => 1;

  const slots: Slot[] = [0].map(() => {
    const canvas = el('canvas', { class: 'cb-isle-canvas' });
    const label = el('div', { class: 'lc-card cb-isle-label' });
    const tools = el('div', { class: 'cb-isle-tools' });
    const box = el('div', { class: 'cb-isle' }, [el('div', { class: 'cb-isle-pic' }, [canvas]), label, tools]);
    return { box, canvas, label, tools, view: null, life: null, signals: null, shown: '' };
  });

  const titleFlag = el('span', { class: 'cb-world-flag' });
  const titleName = el('strong');
  const count = el('span', { class: 'cb-muted' });
  const close = iconButton('close', 'Close the country view', { class: 'lc-round', on: { click: () => api.close() } });
  const head = el('div', { class: 'lc-card cb-world-head' }, [titleFlag, el('div', {}, [titleName, count]), close]);
  const prev = el('div', { class: 'lc-card cb-arrow cb-arrow-left' }, [iconButton('left', 'The kingdom before', { class: 'lc-round', on: { click: () => turn(-1) } })]);
  const next = el('div', { class: 'lc-card cb-arrow cb-arrow-right' }, [iconButton('right', 'The next kingdom', { class: 'lc-round', on: { click: () => turn(1) } })]);
  const strip = el('div', { class: 'cb-strip' }, slots.map((s) => s.box));
  const empty = el('p', { class: 'lc-card cb-world-empty', text: 'No kingdoms yet. Add one in My country → Kingdoms.' });
  const root = el('div', { class: 'cb-world', attrs: { hidden: '', role: 'dialog', 'aria-label': 'Country view', 'data-ui': 'country-view' } }, [strip, empty, head, prev, next]);
  root.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') api.close();
    if (e.key === 'ArrowLeft') turn(-1);
    if (e.key === 'ArrowRight') turn(1);
  });
  root.addEventListener('keyup', (e) => e.stopPropagation());
  root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

  const pages = (): number => Math.max(1, Math.ceil(cities.length / perPage()));
  const turn = (by: number): void => {
    page = Math.max(0, Math.min(pages() - 1, page + by));
    lay();
  };

  /** Draws a city's island in a slot (only if it changed). Resolving takes a moment, so slots wait their turn. */
  const fill = (slot: Slot, city: GalleryCity, wait: number): void => {
    const key = `${city.id}:${city.code.length}:${city.code.slice(-40)}`;
    if (slot.shown === key) return;
    slot.shown = key;
    if (!city.code) return;
    setTimeout(() => {
      if (slot.shown !== key || !api.isOpen) return;
      const read = decodeTown(city.code);
      if (!read.ok) return;
      try {
        if (!slot.view) {
          slot.view = createTownView(slot.canvas, { seaPage: SEA });
          // Pulled back a touch so all of the island shows.
          slot.view.setCamera({ zoom: slot.view.getCamera().zoom * 0.78 });
        }
        const { view } = slot;
        size(slot);
        slot.life?.dispose();
        slot.signals = createSignals(read.world.seed);
        applyCalendar(slot.signals, 'summer', 'clear', true);
        slot.life = createLife(view.stage, slot.signals);
        const terrain = terrainOf(read.world);
        const shape = resolveShape(read.world, terrain);
        const dressing = resolveDressing(shape);
        view.setTown(shape, dressing);
        slot.life.sync({ shape, dressing });
        view.drawSeen?.();
      } catch {
        // This browser could not draw one more island: the slot keeps its picture of the sea.
        slot.shown = '';
      }
    }, wait);
  };

  const size = (slot: Slot): void => {
    const r = slot.canvas.getBoundingClientRect();
    slot.view?.resize(Math.max(1, r.width), Math.max(1, r.height));
  };

  /** Puts the cities of this page into the slots. */
  const lay = (): void => {
    const n = perPage();
    page = Math.min(page, pages() - 1);
    const from = page * n;
    const shownCities = cities.slice(from, from + n);
    count.textContent = cities.length ? ` · kingdom ${from + 1} of ${cities.length}` : '';
    titleName.textContent = host.title();
    titleFlag.replaceChildren(host.flag());
    prev.toggleAttribute('hidden', page === 0);
    next.toggleAttribute('hidden', page >= pages() - 1);
    empty.toggleAttribute('hidden', cities.length > 0);
    let wait = 0;
    slots.forEach((slot, i) => {
      const city = shownCities[i];
      slot.box.toggleAttribute('hidden', !city);
      if (!city) return;
      slot.box.classList.toggle('cb-main', city.capital);
      slot.label.replaceChildren(
        ...(city.capital ? [el('span', { class: 'cb-main-tag', text: '★ Capital' })] : []),
        el('strong', { text: city.name }),
        ...(city.author ? [el('small', { text: `by ${city.author}` })] : []),
        ...(city.note ? [el('small', { class: 'cb-isle-note', text: city.note })] : []),
        ...(city.code ? [] : [el('small', { text: 'Its island has not come yet…' })]),
      );
      slot.label.onclick = (): void => {
        const why = host.goTo(city.id);
        if (why) slot.label.title = why;
        else api.close();
      };
      slot.label.title = `Build in ${city.name}`;

      fill(slot, city, wait);
      wait += 120;
    });
    requestAnimationFrame(() => slots.forEach(size));
  };

  const refresh = async (): Promise<void> => {
    cities = await host.cities();
    if (api.isOpen) lay();
  };

  const onResize = (): void => {
    if (api.isOpen) lay();
  };

  const api = {
    el: root,
    get isOpen() {
      return !root.hasAttribute('hidden');
    },
    open() {
      root.removeAttribute('hidden');
      window.addEventListener('resize', onResize);
      // The capital, the country's main city, is shown first.
      void refresh().then(() => {
        page = Math.max(0, cities.findIndex((c) => c.capital));
        lay();
      });
      clearInterval(refreshTimer);
      // Live: what the others build comes in as it is saved.
      refreshTimer = window.setInterval(() => void refresh(), REFRESH_MS);
      close.focus();
    },
    close() {
      root.setAttribute('hidden', '');
      window.removeEventListener('resize', onResize);
      clearInterval(refreshTimer);
    },
    /** Called from the game's frame loop while open: the islands' people go about; the camera stays still. */
    frame(now: number) {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!api.isOpen) return;
      for (const slot of slots) {
        if (!slot.view || !slot.signals || !slot.life || slot.box.hasAttribute('hidden')) continue;
        slot.life.update(slot.signals.advance(dt));
        slot.view.render(slot.signals);
        if (!seaMatched) matchSea(slot.canvas);
      }
    },
  };
  // A picture of the sea while an island loads.
  for (const s of slots) s.box.querySelector('.cb-isle-pic')?.insertAdjacentHTML('afterbegin', `<span class="cb-isle-wait">${icon('island')}</span>`);
  return api;
}
