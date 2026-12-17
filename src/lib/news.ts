// "Recent activities" on the home page, grouped by year. Most items are derived automatically from the publications and the CV
// (new papers, honors, completed PhD theses, chairing and committee work); content/news.yaml adds anything else (talks, events, roles).
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT, readValidYaml } from './content';
import { newsSchema } from './schemas';
import { getPublications } from './bib';
import { getCv, md } from './cv';

export type NewsKind = 'paper' | 'award' | 'thesis' | 'service' | 'news';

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

  // service from the CV: a one-year role in its year; a longer role only in the year it started, and only once it has
  const thisYear = new Date().getFullYear();
  const year = (date: unknown) => Number(/^\d{4}/.exec(String(date ?? ''))?.[0] ?? NaN);
  const begun = (date: unknown) => year(date) <= thisYear;
  const entries = (section: string) =>
    (cv[section] ?? []) as { name: string; summary?: string; date?: unknown; start_date?: unknown }[];

  for (const c of entries('Chairing and Organization'))
    if (begun(c.date)) push(c.date, 'service', `I was ${md(c.name)}`);
  for (const j of entries('Juries and Award Committees')) {
    if (!begun(j.date)) continue;
    // "... Committee" is a committee; anything else is an award with a jury
    const body = j.name.replace(/ Chair$/, '');
    const committee = / Committee$/.test(body);
    const what = committee ? `the ${body}` : `the jury for the ${body}`;
    const role = / Chair$/.test(j.name) ? 'chair of' : committee ? 'on' : 'a member of';
    push(j.date, 'service', `I was ${role} ${md(what)}`);
  }
  for (const section of ['Authoritative Bodies', 'Editorial Boards'])
    for (const r of entries(section)) {
      if (!begun(r.start_date)) continue;
      // "Member of ..." becomes "a member of ..."; an editorial board entry is "<summary> of <journal>"
      const role = section === 'Editorial Boards' ? `${r.summary ?? 'Editor'} of ${r.name}` : r.name;
      push(r.start_date, 'service', `I became ${md(role.replace(/^Member of/, 'a member of'))}`);
    }
  // program committees: one item per year, listing them all
  // "Symposium on ..." takes an article, a name like "EuroVis" does not
  const named = (name: string) => (/ on /.test(name) ? `the ${name}` : name);
  const committees = new Map<number, string[]>();
  for (const p of entries('Program Committees'))
    if (begun(p.date)) committees.set(year(p.date), [...(committees.get(year(p.date)) ?? []), md(named(p.name))]);
  for (const [y, names] of committees) {
    // names that contain commas themselves are separated by semicolons
    const sep = names.some((n) => n.includes(',')) ? '; ' : ', ';
    const list = names.length > 1 ? `${names.slice(0, -1).join(sep)}${sep.trim()} and ${names.at(-1)}` : names[0];
    push(y, 'service', `I was on the program committee${names.length > 1 ? 's' : ''} of ${list}`);
  }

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
