// Country Builder: drawing a country's flag on a 2D canvas (the settings sheet,
// the corner badge, the city name signs). A flag is a pattern in three
// colours with a symbol, or a picture the player chose.

import type { Country } from './country';

const light = (hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
};

const pictures = new Map<string, HTMLImageElement>();

/** The picture as an image, loading; `ready` runs once when it has loaded. */
function picture(src: string, ready: () => void): HTMLImageElement | null {
  let img = pictures.get(src);
  if (!img) {
    img = new Image();
    img.onload = ready;
    img.src = src;
    pictures.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

export function drawFlag(g: CanvasRenderingContext2D, w: number, h: number, flag: Country['flag'], redraw?: () => void): void {
  const [a, b, c] = flag.colors;
  g.save();
  g.clearRect(0, 0, w, h);
  if (flag.picture) {
    const img = picture(flag.picture, () => redraw?.());
    if (img) {
      g.drawImage(img, 0, 0, w, h);
      g.restore();
      return;
    }
  }
  g.fillStyle = a;
  g.fillRect(0, 0, w, h);
  g.fillStyle = b;
  switch (flag.pattern) {
    case 'across':
      g.fillRect(0, h / 3, w, h / 3);
      g.fillStyle = c;
      g.fillRect(0, (2 * h) / 3, w, h / 3 + 1);
      break;
    case 'down':
      g.fillRect(w / 3, 0, w / 3, h);
      g.fillStyle = c;
      g.fillRect((2 * w) / 3, 0, w / 3 + 1, h);
      break;
    case 'cross':
      g.fillRect(w * 0.3, 0, h * 0.24, h);
      g.fillRect(0, h * 0.38, w, h * 0.24);
      g.fillStyle = c;
      g.fillRect(w * 0.3 + h * 0.06, 0, h * 0.12, h);
      g.fillRect(0, h * 0.44, w, h * 0.12);
      break;
    case 'saltire':
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(w / 2, h / 2);
      g.lineTo(0, h);
      g.moveTo(w, 0);
      g.lineTo(w / 2, h / 2);
      g.lineTo(w, h);
      g.fill();
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(w / 2, h * 0.18);
      g.lineTo(w * 0.62, h / 2);
      g.lineTo(w / 2, h * 0.82);
      g.lineTo(w * 0.38, h / 2);
      g.fill();
      break;
    case 'corner':
      g.fillRect(0, h / 2, w, h / 2);
      g.fillStyle = c;
      g.fillRect(0, 0, w * 0.45, h * 0.55);
      break;
    case 'plain':
      break;
  }
  if (flag.symbol) {
    const corner = flag.pattern === 'corner';
    g.font = `bold ${Math.round(h * (corner ? 0.36 : 0.5))}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // The symbol sits on the middle colour (or the corner box): light on dark, dark on light.
    const under = corner ? c : flag.pattern === 'saltire' || flag.pattern === 'plain' ? (flag.pattern === 'plain' ? a : c) : b;
    g.fillStyle = light(under) ? '#3a2f2a' : '#fdfaf3';
    g.lineWidth = Math.max(1, h / 30);
    g.strokeStyle = 'rgba(58,47,42,0.55)';
    const x = corner ? w * 0.225 : w / 2, y = corner ? h * 0.28 : h / 2 + h * 0.02;
    g.strokeText(flag.symbol, x, y);
    g.fillText(flag.symbol, x, y);
  }
  g.restore();
}

/** A flag as a canvas element, w×h CSS pixels, sharp on a dense screen. */
export function flagCanvas(w: number, h: number, flag: Country['flag'], cls = 'cb-flag'): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.className = cls;
  paintFlag(cv, w, h, flag);
  return cv;
}

export function paintFlag(cv: HTMLCanvasElement, w: number, h: number, flag: Country['flag']): void {
  const d = Math.min(3, window.devicePixelRatio || 1);
  cv.width = Math.round(w * d);
  cv.height = Math.round(h * d);
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
  const g = cv.getContext('2d');
  if (!g) return;
  const go = (): void => {
    g.setTransform(d, 0, 0, d, 0, 0);
    drawFlag(g, w, h, flag, go);
  };
  go();
}

/** A picture the player chose, made small enough to keep: a JPEG at most 240×160. */
export function shrinkPicture(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Choose a picture file.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 240 / img.naturalWidth, 160 / img.naturalHeight);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.naturalWidth * s));
      cv.height = Math.max(1, Math.round(img.naturalHeight * s));
      const g = cv.getContext('2d')!;
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That picture could not be read.'));
    };
    img.src = url;
  });
}
