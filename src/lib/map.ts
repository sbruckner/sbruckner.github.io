// Layout of the publication map, computed at build time:
// similar papers end up near each other (t-SNE on the text similarity also used for related papers),
// thumbnails are pushed apart so none overlap, and words from the papers' keywords name the clusters.
// Everything is deterministic, so the map looks the same on every build until the papers change.
import type { Publication } from './bib';
import { cosine, themesOf, vectors } from './themes';

/** Positions are in thumbnail units: a thumbnail is 1 × 1, centred on (x, y). */
export interface MapLayout {
  width: number;
  height: number;
  papers: { key: string; x: number; y: number }[];
  /** size: font size in thumbnail units; keys: the papers the word stands for */
  labels: { text: string; x: number; y: number; size: number; keys: string[] }[];
}

const keywordsOf = (p: Publication) => [...new Set(p.keywords.map((k) => k.toLowerCase().trim()).filter(Boolean))];

/** A small seeded random generator, so the layout is the same on every build. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact t-SNE on a matrix of squared distances; returns 2D points. Small n only (O(n²) per step). */
function tsne(D: number[][], perplexity = 12, iterations = 1000): [number, number][] {
  const n = D.length;
  const P = D.map(() => new Float64Array(n));
  const target = Math.log(perplexity);
  for (let i = 0; i < n; i++) {
    let beta = 1,
      lo = 0,
      hi = Infinity;
    for (let tries = 0; tries < 60; tries++) {
      let sum = 0,
        dp = 0;
      for (let j = 0; j < n; j++) {
        const p = j === i ? 0 : Math.exp(-D[i][j] * beta);
        P[i][j] = p;
        sum += p;
        dp += D[i][j] * p;
      }
      sum ||= 1e-12;
      const entropy = Math.log(sum) + (beta * dp) / sum;
      for (let j = 0; j < n; j++) P[i][j] /= sum;
      if (Math.abs(entropy - target) < 1e-5) break;
      if (entropy > target) {
        lo = beta;
        beta = hi === Infinity ? beta * 2 : (beta + hi) / 2;
      } else {
        hi = beta;
        beta = (beta + lo) / 2;
      }
    }
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++) P[i][j] = P[j][i] = Math.max((P[i][j] + P[j][i]) / (2 * n), 1e-12);

  const rand = random(42);
  const Y = Array.from({ length: n }, () => [(rand() - 0.5) * 1e-2, (rand() - 0.5) * 1e-2]);
  const step = Y.map(() => [0, 0]);
  const gain = Y.map(() => [1, 1]);
  const num = D.map(() => new Float64Array(n));
  for (let it = 0; it < iterations; it++) {
    const exaggeration = it < 250 ? 12 : 1;
    const momentum = it < 250 ? 0.5 : 0.8;
    let sumQ = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < i; j++) {
        const q = 1 / (1 + (Y[i][0] - Y[j][0]) ** 2 + (Y[i][1] - Y[j][1]) ** 2);
        num[i][j] = num[j][i] = q;
        sumQ += 2 * q;
      }
    for (let i = 0; i < n; i++) {
      const g = [0, 0];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const f = (exaggeration * P[i][j] - num[i][j] / sumQ) * num[i][j];
        g[0] += 4 * f * (Y[i][0] - Y[j][0]);
        g[1] += 4 * f * (Y[i][1] - Y[j][1]);
      }
      for (const d of [0, 1]) {
        gain[i][d] = Math.sign(g[d]) !== Math.sign(step[i][d]) ? gain[i][d] + 0.2 : Math.max(gain[i][d] * 0.8, 0.01);
        step[i][d] = momentum * step[i][d] - 100 * gain[i][d] * g[d];
      }
    }
    const mean = [0, 0];
    for (let i = 0; i < n; i++)
      for (const d of [0, 1]) {
        Y[i][d] += step[i][d];
        mean[d] += Y[i][d] / n;
      }
    for (const y of Y) ((y[0] -= mean[0]), (y[1] -= mean[1]));
  }
  return Y as [number, number][];
}

/** Rotates the points so their longest extent is horizontal (the map is wider than tall). */
function alignHorizontally(Y: [number, number][]) {
  let xx = 0,
    yy = 0,
    xy = 0;
  for (const [x, y] of Y) ((xx += x * x), (yy += y * y), (xy += x * y));
  const a = -0.5 * Math.atan2(2 * xy, xx - yy);
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return Y.map(([x, y]) => [x * c - y * s, x * s + y * c] as [number, number]);
}

const MAX_WORDS = 26;
const RADIUS = 2.5; // papers this close (in thumbnails) count as one group for a word
const WIDTH = 19; // thumbnails across the map, roughly
const HEIGHT = 11;
const GAP = 0.2; // space between thumbnails, in thumbnail units

export function mapLayout(pubs: Publication[]): MapLayout {
  const vec = vectors(pubs);
  const themes = pubs.map((p) => new Set(themesOf(p)));
  const keywords = pubs.map((p) => new Set(keywordsOf(p)));
  const overlap = (a: Set<string>, b: Set<string>) =>
    [...a].filter((x) => b.has(x)).length / (new Set([...a, ...b]).size || 1);
  // similarity: wording, plus shared keywords and research themes (these also help papers without an abstract)
  const D = pubs.map((p, i) =>
    pubs.map((q, j) => {
      if (i === j) return 0;
      const text = cosine(vec.get(p.key)!, vec.get(q.key)!);
      const sim = Math.min(1, text + 0.4 * overlap(keywords[i], keywords[j]) + 0.15 * overlap(themes[i], themes[j]));
      return 2 - 2 * sim;
    })
  );
  let Y = alignHorizontally(tsne(D));

  // scale to about WIDTH × HEIGHT thumbnails (outliers aside), a landscape shape that fits a screen;
  // pushing overlaps apart below spreads it a little more
  const spread = (d: 0 | 1) => {
    const v = Y.map((y) => y[d]).sort((a, b) => a - b);
    return v[Math.floor(v.length * 0.97)] - v[Math.floor(v.length * 0.03)];
  };
  const [sx, sy] = [WIDTH / spread(0), HEIGHT / spread(1)];
  Y = Y.map(([x, y]) => [x * sx, y * sy]);
  // outliers come in to just beyond the rest, so they don't stretch the map
  const bounds = ([0, 1] as const).map((d) => {
    const v = Y.map((y) => y[d]).sort((a, b) => a - b);
    return [v[Math.floor(v.length * 0.03)] - 1.5, v[Math.floor(v.length * 0.97)] + 1.5];
  });
  Y = Y.map((y) => y.map((v, d) => Math.min(Math.max(v, bounds[d][0]), bounds[d][1])) as [number, number]);

  // thumbnails and words as boxes; overlapping boxes are pushed apart, with a spring back to where they started.
  // First the thumbnails alone; then each word goes to the middle of its papers and the thumbnails make room for it.
  type Box = { x: number; y: number; ax: number; ay: number; w: number; h: number; mass: number };
  const boxes: Box[] = Y.map(([x, y]) => ({ x, y, ax: x, ay: y, w: 1, h: 1, mass: 1 }));
  const relax = (iterations: number) => {
    for (let it = 0; it < iterations; it++) {
      const pull = it < iterations * 0.75 ? 0.02 : 0;
      for (const b of boxes) ((b.x += (b.ax - b.x) * pull), (b.y += (b.ay - b.y) * pull));
      for (let i = 0; i < boxes.length; i++)
        for (let j = 0; j < i; j++) {
          const [a, b] = [boxes[i], boxes[j]];
          const dx = b.x - a.x || 1e-6,
            dy = b.y - a.y || 1e-6;
          const ox = (a.w + b.w) / 2 + GAP - Math.abs(dx);
          const oy = (a.h + b.h) / 2 + GAP - Math.abs(dy);
          if (ox <= 0 || oy <= 0) continue;
          const share = b.mass / (a.mass + b.mass);
          if (ox < oy) ((a.x -= Math.sign(dx) * ox * share), (b.x += Math.sign(dx) * ox * (1 - share)));
          else ((a.y -= Math.sign(dy) * oy * share), (b.y += Math.sign(dy) * oy * (1 - share)));
        }
    }
  };
  relax(300);
  for (const b of boxes) ((b.ax = b.x), (b.ay = b.y));

  // words: each keyword is a candidate where its papers are densest. It names that place only if at least a third of
  // its papers are there; keywords found all over the map ("interaction", "survey") describe a kind of paper, not a
  // place. Words with more papers there go first; a word that would crowd one already placed is left out.
  const papersOf = new Map<string, number[]>();
  pubs.forEach((p, i) => keywordsOf(p).forEach((w) => papersOf.set(w, [...(papersOf.get(w) ?? []), i])));
  const candidates = [...papersOf].flatMap(([text, all]) => {
    const near = (i: number) =>
      all.filter((j) => Math.hypot(boxes[i].x - boxes[j].x, boxes[i].y - boxes[j].y) < RADIUS);
    const keys = near(all.reduce((best, i) => (near(i).length > near(best).length ? i : best)));
    if (keys.length < 2 || keys.length < all.length / 3) return [];
    const x = keys.reduce((s, i) => s + boxes[i].x, 0) / keys.length;
    const y = keys.reduce((s, i) => s + boxes[i].y, 0) / keys.length;
    return [{ text, keys, x, y, score: keys.length * Math.sqrt(keys.length / all.length) }];
  });
  candidates.sort((a, b) => b.score - a.score || b.keys.length - a.keys.length || a.text.localeCompare(b.text));
  const chosen: typeof candidates = [];
  for (const c of candidates)
    if (chosen.length < MAX_WORDS && !chosen.some((l) => Math.abs(l.x - c.x) < 2.5 && Math.abs(l.y - c.y) < 0.8))
      chosen.push(c);

  const labels = chosen.map((l) => {
    const size = Math.min(0.5, 0.33 + 0.05 * Math.log2(l.keys.length - 1));
    const box = { x: l.x, y: l.y, ax: l.x, ay: l.y, w: l.text.length * size * 0.6 + 0.2, h: size * 1.25, mass: 8 };
    boxes.push(box);
    return { l, size, box };
  });
  relax(500);

  const margin = 0.3;
  const left = Math.min(...boxes.map((b) => b.x - b.w / 2)) - margin;
  const top = Math.min(...boxes.map((b) => b.y - b.h / 2)) - margin;
  const width = Math.max(...boxes.map((b) => b.x + b.w / 2)) + margin - left;
  const height = Math.max(...boxes.map((b) => b.y + b.h / 2)) + margin - top;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    width: round(width),
    height: round(height),
    papers: pubs.map((p, i) => ({ key: p.key, x: round(boxes[i].x - left), y: round(boxes[i].y - top) })),
    labels: labels.map(({ l, size, box }) => ({
      text: l.text,
      x: round(box.x - left),
      y: round(box.y - top),
      size: round(size),
      keys: l.keys.map((i) => pubs[i].key),
    })),
  };
}
