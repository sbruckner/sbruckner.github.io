// Reads content/publications.bib at build time and turns it into publication records.
//
// Files are found by citation key in content/papers/:
//   KEY.pdf           the paper
//   KEY.png|jpg       its thumbnail
//   KEY-Poster.pdf    a poster (optional)
// Optional BibTeX fields:
//   video, talk, code, demo URLs (talk: a recorded presentation; demo: an interactive demo);
//                     video, talk and demo may list several, separated by commas
//   supp              URL, or a file name in content/papers/
//   pdf               URL, to link a PDF hosted elsewhere
//   selected = {true} paper is listed on the home page
//   note              shown below the venue; an award ("Best Paper Award at ...") gets a badge
//   replicability     URL of the paper's entry at replicabilitystamp.org (Graphics Replicability Stamp); gets a badge
import fs from 'node:fs';
import path from 'node:path';
import { initSync, parse, parseVerbatim } from '@retorquere/bibtex-parser';
import { site } from './site';
import { CONTENT, fileUrl } from './content';

export type Category = 'journal' | 'conference' | 'other';

export interface Author {
  first: string;
  last: string;
  self: boolean;
}

export interface Publication {
  key: string;
  type: string;
  category: Category;
  title: string; // HTML
  titleText: string; // plain text
  authors: Author[];
  year: number;
  month?: number; // 1–12, if the entry has one
  venue: string; // HTML, e.g. "<em>Computer Graphics Forum</em>, 36(3):135–144"
  venueName: string; // plain text journal/booktitle/school, for metadata
  award?: string;
  note?: string;
  replicability?: string; // URL of the Graphics Replicability Stamp entry
  abstract?: string; // HTML
  keywords: string[];
  projects: string[]; // research projects the paper belongs to (bib field project, comma-separated)
  selected: boolean;
  // more: further URLs of the same kind (several videos or demos), shown as numbers after the first
  links: { label: string; href: string; icon: string; more?: string[] }[];
  pdf?: string;
  doi?: string;
  pages?: { first: string; last?: string };
  volume?: string;
  number?: string;
  bibtex: string;
}

const ROOT = process.cwd();
const BIB = path.join(CONTENT, 'publications.bib');

// fields that only drive the website and are left out of the BibTeX export
const INTERNAL = new Set([
  'abstract',
  'images',
  'preview',
  'pdf',
  'supp',
  'video',
  'talk',
  'vid',
  'code',
  'demo',
  'selected',
  'bibtex_show',
  'project',
  'owner',
  'timestamp',
  'keywords',
  'affiliation',
  'event',
  'extra',
  'proceedings',
  'url',
  'note',
  'replicability',
]);

let cache: Publication[] | undefined;

function initParser() {
  const wasm = path.join(ROOT, 'node_modules/@retorquere/bibtex-parser/dist/bibtex_parser_bg.wasm');
  initSync({ module: fs.readFileSync(wasm) });
}

// normalize odd Unicode the LaTeX conversion can produce (e.g. dotless i + combining acute)
const clean = (s: string) => s.replace(/ı́/g, 'í').normalize('NFC').trim();
const stripTags = (s: string) => s.replace(/<[^>]+>/g, '');
const str = (v: unknown) => (v == null ? undefined : clean(Array.isArray(v) ? v.join(', ') : String(v)));

// sentence case keeps the first word after a colon lowercase in some cases; capitalize it consistently
const capitalizeAfterColon = (s: string) => s.replace(/([:?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase());

function category(type: string): Category {
  if (type === 'article') return 'journal';
  if (type === 'inproceedings') return 'conference';
  return 'other';
}

function venueOf(type: string, f: Record<string, any>): { html: string; name: string } {
  const pages = str(f.pages);
  switch (type) {
    case 'article': {
      const journal = str(f.journal) ?? '';
      let detail = str(f.volume) ?? '';
      if (detail && f.number) detail += `(${str(f.number)})`;
      if (pages) detail += detail ? `:${pages}` : pages;
      return { html: `<em>${journal}</em>${detail ? `, ${detail}` : ''}`, name: journal };
    }
    case 'inproceedings':
    case 'incollection': {
      const book = str(f.booktitle) ?? '';
      const parts = [`<em>${book}</em>`];
      if (type === 'incollection' && f.publisher) parts.push(str(f.publisher)!);
      if (pages) parts.push(`${pages.includes('–') ? 'pp.' : 'p.'} ${pages}`);
      return { html: (type === 'incollection' ? 'In ' : '') + parts.join(', '), name: book };
    }
    case 'phdthesis':
    case 'mastersthesis': {
      const school = str(f.school) ?? '';
      return { html: `${type === 'phdthesis' ? 'PhD thesis' : 'Master’s thesis'}, ${school}`, name: school };
    }
    default: {
      const how = (str(f.howpublished) ?? str(f.booktitle) ?? str(f.institution) ?? '').replace(
        new RegExp(`\\s+${str(f.year)}$`),
        ''
      );
      const where = str(f.school) ?? str(f.institution);
      return { html: [how, where].filter(Boolean).join(', '), name: how };
    }
  }
}

// field order of the BibTeX export; unknown fields follow in source order
const ORDER = [
  'author',
  'title',
  'journal',
  'booktitle',
  'editor',
  'series',
  'volume',
  'number',
  'chapter',
  'pages',
  'school',
  'institution',
  'howpublished',
  'publisher',
  'address',
  'location',
  'month',
  'year',
  'isbn',
  'issn',
  'doi',
];

function bibtexOf(type: string, key: string, fields: Record<string, string>): string {
  const rank = (k: string) => (ORDER.indexOf(k) < 0 ? ORDER.length : ORDER.indexOf(k));
  const keep = Object.entries(fields)
    .map(([k, v]) => [k.toLowerCase(), v] as const)
    .filter(([k]) => !INTERNAL.has(k))
    .sort((a, b) => rank(a[0]) - rank(b[0]));
  const width = Math.max(...keep.map(([k]) => k.length));
  const body = keep.map(([k, v]) => `  ${k.padEnd(width)} = {${v.trim().replace(/\s+/g, ' ')}}`).join(',\n');
  return `@${type}{${key},\n${body}\n}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function monthOf(value: unknown): number | undefined {
  const m = String(value ?? '')
    .trim()
    .toLowerCase();
  const n = /^\d+$/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3)) + 1;
  return n >= 1 && n <= 12 ? n : undefined;
}

export function getPublications(): Publication[] {
  if (cache) return cache;
  initParser();
  const text = fs.readFileSync(BIB, 'utf8');
  // titles in sentence case (respects {braces}); all other fields keep their capitalization
  const sentence = parse(text);
  const asIs = parse(text, { english: [] });
  const verbatim = parseVerbatim(text);
  const titles = new Map(sentence.entries.map((e) => [e.key, e.fields.title as string]));
  const raw = new Map(verbatim.entries.map((e) => [e.key, e.fields]));

  cache = asIs.entries.map((e) => {
    const f = e.fields as Record<string, any>;
    const type = e.type.toLowerCase();
    const title = capitalizeAfterColon(clean(titles.get(e.key) ?? f.title ?? ''));
    const authors: Author[] = (f.author ?? []).map((a: any) => {
      const first = clean(a.firstName ?? '');
      const last = clean(a.lastName ?? a.name ?? '');
      const self = last === site.self.last && first.startsWith(site.self.first);
      return { first, last, self };
    });
    const note = str(f.note);
    const isAward = note && /award|prize|honorable mention|best /i.test(note);
    const venue = venueOf(type, f);
    const pdf = f.pdf ? str(f.pdf) : fileUrl(`papers/${e.key}.pdf`);
    const poster = fileUrl(`papers/${e.key}-Poster.pdf`);
    const supp = f.supp ? (str(f.supp)!.includes('://') ? str(f.supp) : fileUrl(`papers/${str(f.supp)}`)) : undefined;
    const doi = str(f.doi)?.replace(/^https?:\/\/(dx\.)?doi\.org\//, '');

    const links: Publication['links'] = [];
    if (pdf) links.push({ label: 'PDF', href: pdf, icon: 'mdi:file-pdf-box' });
    if (doi) links.push({ label: 'DOI', href: `https://doi.org/${doi}`, icon: 'mdi:link-variant' });
    // video, talk and demo may list several URLs, separated by commas: one link, numbered if there are more
    const several = (list: string | undefined, label: string, icon: string) => {
      const [href, ...more] = list?.split(/[\s,]+/).filter(Boolean) ?? [];
      if (href) links.push({ label, href, icon, ...(more.length ? { more } : {}) });
    };
    several(str(f.video), 'Video', 'mdi:play-circle-outline');
    several(str(f.talk), 'Talk', 'mdi:account-voice');
    several(str(raw.get(e.key)?.demo), 'Demo', 'mdi:gesture-tap');
    if (f.code) links.push({ label: 'Code', href: str(f.code)!, icon: 'mdi:code-tags' });
    if (supp) links.push({ label: 'Supplement', href: supp, icon: 'mdi:paperclip' });
    if (poster) links.push({ label: 'Poster', href: poster, icon: 'mdi:presentation' });

    const pages = str(f.pages)?.split(/[–-]+/);
    return {
      key: e.key,
      type,
      category: category(type),
      title,
      titleText: stripTags(title),
      authors,
      year: Number(f.year),
      month: monthOf(f.month),
      venue: venue.html,
      venueName: stripTags(venue.name),
      award: isAward ? note : undefined,
      note: isAward ? undefined : note,
      replicability: str(raw.get(e.key)?.replicability), // verbatim: the URL has a #
      abstract: str(f.abstract),
      keywords: (f.keywords ?? []).map(clean),
      projects: (str(f.project) ?? '').split(/\s*,\s*/).filter(Boolean),
      selected: String(f.selected).toLowerCase() === 'true',
      links,
      pdf,
      doi,
      pages: pages ? { first: pages[0], last: pages[1] } : undefined,
      volume: str(f.volume),
      number: str(f.number),
      bibtex: bibtexOf(type, e.key, raw.get(e.key) ?? {}),
    } satisfies Publication;
  });
  // newest first; keep file order within a year
  cache.sort((a, b) => b.year - a.year);
  return cache;
}

export const authorName = (a: Author) => `${a.first} ${a.last}`.trim();
