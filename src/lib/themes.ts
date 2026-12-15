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

/** Up to `n` papers related to `pub` by shared co-authors, keywords and themes. */
export function relatedTo(pub: Publication, all: Publication[], n = 3): Publication[] {
  const people = (p: Publication) => new Set(p.authors.filter((a) => !a.self).map((a) => a.last));
  const mine = {
    people: people(pub),
    keywords: new Set(pub.keywords.map((k) => k.toLowerCase())),
    themes: new Set(themesOf(pub)),
  };
  return all
    .filter((p) => p.key !== pub.key)
    .map((p) => {
      const score =
        2 * [...people(p)].filter((a) => mine.people.has(a)).length +
        2 * p.keywords.filter((k) => mine.keywords.has(k.toLowerCase())).length +
        themesOf(p).filter((t) => mine.themes.has(t)).length;
      return { p, score };
    })
    .filter((r) => r.score >= 3)
    .sort((a, b) => b.score - a.score || b.p.year - a.p.year)
    .slice(0, n)
    .map((r) => r.p);
}
