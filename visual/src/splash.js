import { glyphs } from './splash-outlines.js';

export const splashDuration = 2000;
const svgNS = 'http://www.w3.org/2000/svg';
const ease = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const precision = value => value.toFixed(2);

function sampleContour(path) {
  const count = 72;
  const length = path.getTotalLength();
  const points = Array.from({ length: count }, (_, index) => path.getPointAtLength(length * index / count));
  const anchor = points.reduce((best, point, index) => point.x < points[best].x ? index : best, 0);
  return [...points.slice(anchor), ...points.slice(0, anchor)];
}

function wave(x, time) {
  const envelope = Math.exp(-(((x - 190) / 91) ** 2));
  return 50 + envelope * (8.6 * Math.sin(x * .105 - time * 7) + 4 * Math.sin(x * .19 + time * 11));
}

function transform(glyph, time, progress) {
  return glyph.contours.map((points, contour) => {
    const left = contour ? (glyph.left + glyph.right) / 2 - .2 : glyph.left;
    const right = contour ? left + .4 : glyph.right;
    return points.map(({ x, y }, index) => {
      const position = index / points.length * 2;
      const wx = left + ((position <= 1 ? position : 2 - position) * (right - left));
      const wy = wave(wx, time) + (contour ? .05 : position <= 1 ? -.72 : .72);
      return (index === 0 ? 'M' : 'L') + precision(wx + (x - wx) * progress) + ' ' + precision(wy + (y - wy) * progress);
    }).join('') + 'Z';
  }).join('');
}

export function startSplash(splash) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches || document.hidden) {
    splash.remove();
    return;
  }

  const artwork = splash.querySelector('svg');
  const dot = artwork.querySelector('circle');
  const start = performance.now();
  artwork.style.opacity = '0';
  splash.hidden = false;
  const shapes = glyphs.map(([left, right, outlines]) => {
    const path = document.createElementNS(svgNS, 'path');
    artwork.insertBefore(path, dot);
    const contours = outlines.map(outline => {
      path.setAttribute('d', outline);
      return sampleContour(path);
    });
    return { path, left, right, contours, letters: outlines.join('') };
  });
  let frame;
  const finish = () => {
    cancelAnimationFrame(frame);
    clearTimeout(deadline);
    reduced.removeEventListener('change', finish);
    splash.remove();
  };
  const deadline = setTimeout(finish, Math.max(0, splashDuration - (performance.now() - start)));
  reduced.addEventListener('change', finish, { once: true });

  function draw(now) {
    const elapsed = now - start;
    if (elapsed >= splashDuration) return finish();
    const morph = ease((elapsed - 800) / 700);
    const settle = ease((elapsed - 1320) / 380);
    artwork.style.opacity = String(ease(elapsed / 300));
    splash.style.opacity = String(1 - ease((elapsed - 1800) / 200));
    artwork.style.color = 'rgb(' +
      Math.round(226 * settle) + ' ' + Math.round(191 + 41 * settle) + ' ' + Math.round(239 + settle) + ')';
    artwork.style.setProperty('--splash-glow', String(.33 * (1 - settle)));
    for (const glyph of shapes) {
      glyph.path.setAttribute('d', morph === 1 ? glyph.letters : transform(glyph, elapsed / 1000, morph));
    }
    dot.setAttribute('r', precision(7.8 * ease((elapsed - 1460) / 260)));
    frame = requestAnimationFrame(draw);
  }

  draw(performance.now());
}
