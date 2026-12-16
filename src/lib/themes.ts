// Research themes from content/site.yaml, matched against paper titles and keywords.
import { site } from './site';
import { getPublications, type Publication } from './bib';

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/** A theme is only shown once it has at least this many papers. */
const MIN_PAPERS = 5;

const matches = (t: { terms: string[] }, pub: Publication) => {
  const text = `${pub.titleText} ${pub.keywords.join(' ')}`.toLowerCase();
  return t.terms.some((term) => text.includes(term.toLowerCase()));
};

/** "2026-11" style key of a paper's date, for ordering. */
const dateKey = (p: Publication) => `${p.year}-${String(p.month ?? 0).padStart(2, '0')}`;

// themes with enough papers, ordered by their most recent paper (ties: more papers in the last five years first)
export const themes = site.themes
  .map((t) => {
    const papers = getPublications().filter((p) => matches(t, p));
    const latest = papers.map(dateKey).sort().pop() ?? '';
    const since = new Date().getFullYear() - 5;
    return { ...t, id: slug(t.name), n: papers.length, latest, recent: papers.filter((p) => p.year > since).length };
  })
  .filter((t) => t.n >= MIN_PAPERS)
  .sort((a, b) => b.latest.localeCompare(a.latest) || b.recent - a.recent)
  .map(({ n, latest, recent, ...t }) => t);

export function themesOf(pub: Publication): string[] {
  return themes.filter((t) => matches(t, pub)).map((t) => t.id);
}

// --- text similarity: TF-IDF vectors of title (counted twice), keywords and abstract ---

// common English words and words every visualization paper uses; they say nothing about the topic
const STOP = new Set(
  `a about above across after against all also although among an and any are as at be because been before being
  between both but by can could did do does done during each either et etc few for from further had has have how
  however i if in into is it its itself just less may more most much must new not now of on one only or other our
  over own per present presented propose proposed same several should show shown since so some such than that the
  their them then there these they this those through thus to two under up upon us use used uses using very via was
  we well were what when where whether which while who will with within without would yet
  approach approaches based data paper method methods results technique techniques visual visualization
  visualizations visualize work`.split(/\s+/)
);

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    // a crude stemmer: "volumes"/"volume", "rendering"/"render" count as the same word
    .map((w) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, ''))
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));

export type Vector = Map<string, number>;
const vectorCache = new WeakMap<Publication[], Map<string, Vector>>();

/** One unit-length TF-IDF vector per paper, computed once per list of papers. */
export function vectors(all: Publication[]): Map<string, Vector> {
  let cached = vectorCache.get(all);
  if (cached) return cached;
  const docs = all.map((p) => {
    const text = `${p.titleText} ${p.titleText} ${p.keywords.join(' ')} ${p.abstract ?? ''}`;
    const tf = new Map<string, number>();
    for (const w of words(text)) tf.set(w, (tf.get(w) ?? 0) + 1);
    return { key: p.key, tf };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  cached = new Map();
  for (const d of docs) {
    const v: Vector = new Map();
    for (const [w, n] of d.tf) if (df.get(w)! > 1) v.set(w, (1 + Math.log(n)) * Math.log(docs.length / df.get(w)!));
    const len = Math.hypot(...v.values()) || 1;
    for (const [w, x] of v) v.set(w, x / len);
    cached.set(d.key, v);
  }
  vectorCache.set(all, cached);
  return cached;
}

export const cosine = (a: Vector, b: Vector) => {
  let s = 0;
  for (const [w, x] of a) s += x * (b.get(w) ?? 0);
  return s;
};

/**
 * Up to `n` papers related to `pub`, found automatically: similar wording of title, keywords and abstract,
 * shared co-authors, keywords, research themes and projects (bib field project).
 */
export function relatedTo(pub: Publication, all: Publication[], n = 3): Publication[] {
  const people = (p: Publication) => new Set(p.authors.filter((a) => !a.self).map((a) => a.last));
  const vec = vectors(all);
  const mine = {
    people: people(pub),
    keywords: new Set(pub.keywords.map((k) => k.toLowerCase())),
    themes: new Set(themesOf(pub)),
    projects: new Set(pub.projects),
    text: vec.get(pub.key)!,
  };
  return all
    .filter((p) => p.key !== pub.key)
    .map((p) => {
      const score =
        10 * cosine(mine.text, vec.get(p.key)!) +
        2 * [...people(p)].filter((a) => mine.people.has(a)).length +
        2 * p.keywords.filter((k) => mine.keywords.has(k.toLowerCase())).length +
        themesOf(p).filter((t) => mine.themes.has(t)).length +
        p.projects.filter((x) => mine.projects.has(x)).length;
      return { p, score };
    })
    .filter((r) => r.score >= 3)
    .sort((a, b) => b.score - a.score || b.p.year - a.p.year)
    .slice(0, n)
    .map((r) => r.p);
}
