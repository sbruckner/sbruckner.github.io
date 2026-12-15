// "Recent activities" on the home page, grouped by year. Most items are derived automatically from the publications and the CV
// (new papers, honors, completed PhD theses); content/news.yaml adds anything else (talks, events, roles).
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT, readValidYaml } from './content';
import { newsSchema } from './schemas';
import { getPublications } from './bib';
import { getCv, md } from './cv';

export type NewsKind = 'paper' | 'award' | 'thesis' | 'news';

export interface NewsItem {
  sortKey: string; // YYYY-MM-DD, missing parts as 00 so undated months sort last within their year
  label: string; // "Oct 2025" or "2025"
  kind: NewsKind;
  html: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Accepts 2025, "2025-10", "2025-10-03" or a Date (YAML turns full dates into Dates). */
function dated(value: unknown): Pick<NewsItem, 'sortKey' | 'label'> | undefined {
  const s = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '');
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(s.trim());
  if (!m) return undefined;
  const [, y, mo, d] = m;
  const pad = (v?: string) => (v ?? '0').padStart(2, '0');
  return {
    sortKey: `${y}-${pad(mo)}-${pad(d)}`,
    label: mo ? `${MONTHS[Number(mo) - 1]} ${y}` : y,
  };
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Whole years, newest first, until at least `minimum` items are listed; a year is never cut off.
 * Within a year, every honor, thesis and news.yaml entry is listed, but at most `papersPerYear` papers (the newest).
 */
export function getNews(minimum = 5, papersPerYear = 3): NewsItem[] {
  const items: NewsItem[] = [];
  const push = (date: unknown, kind: NewsKind, html: string) => {
    const d = dated(date);
    if (d) items.push({ ...d, kind, html });
  };

  for (const p of getPublications())
    push(
      p.month ? `${p.year}-${p.month}` : p.year,
      'paper',
      `<a href="/publications/${p.key}/">${escape(p.titleText)}</a> <span class="news-meta">${escape(p.venueName)}</span>`
    );

  const cv = getCv().raw;
  for (const h of (cv['Honors and Awards'] ?? []) as { name: string; date: unknown }[])
    push(h.date, 'award', md(h.name));
  for (const t of (cv['Supervised PhD Theses'] ?? []) as { name: string; date: unknown; summary?: string }[])
    push(t.date, 'thesis', `${escape(t.name)} completed a PhD thesis${t.summary ? `: ${md(t.summary)}` : ''}`);

  if (fs.existsSync(path.join(CONTENT, 'news.yaml')))
    for (const n of readValidYaml('news.yaml', newsSchema)) push(n.date, 'news', md(n.text));

  items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  const years = [...new Set(items.map((n) => n.sortKey.slice(0, 4)))];
  const shown: NewsItem[] = [];
  for (const year of years) {
    if (shown.length >= minimum) break;
    let papers = 0;
    shown.push(...items.filter((n) => n.sortKey.startsWith(year) && (n.kind !== 'paper' || ++papers <= papersPerYear)));
  }
  return shown;
}
