// Reads content/cv.yaml (RenderCV format, https://docs.rendercv.com) and normalizes
// every entry into a row for the CV page.
import fs from 'node:fs';
import path from 'node:path';
import { load as loadYaml } from 'js-yaml';
import { CONTENT } from './content';

type Date = string | number;
interface DatedEntry {
  date?: Date;
  start_date?: Date;
  end_date?: Date;
  location?: string;
  summary?: string;
  highlights?: string[];
}
export interface Experience extends DatedEntry {
  company: string;
  position: string;
}
export interface Education extends DatedEntry {
  institution: string;
  area: string;
  degree?: string;
}
export interface Normal extends DatedEntry {
  name: string;
}
type Entry = Experience | Education | Normal | { label: string; details: string } | { bullet: string } | string;

export interface Row {
  when: string;
  title?: string; // HTML
  subtitle?: string; // HTML
  summary?: string; // HTML
  highlights: string[]; // HTML
  items: string[]; // HTML, for grouped one-line entries
}

export interface Section {
  id: string;
  title: string;
  labels?: { label: string; details: string }[]; // one-line entries (label: details)
  rows: Row[];
}

export interface Cv {
  name: string;
  sections: Section[];
  experience: Experience[];
  education: Education[];
  raw: Record<string, Entry[]>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// the Markdown subset RenderCV supports: [links](url), **bold**, *italic*
export function md(text: unknown): string {
  return escape(String(text ?? ''))
    .replace(
      /\[([^\]]+)\]\(([^)\s]+)\)/g,
      (_, t, u) => `<a href="${u.replace(/^https:\/\/sbruckner\.github\.io/, '')}">${t}</a>`
    )
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
}

const formatDate = (d: Date) => {
  const m = String(d).match(/^(\d{4})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(d);
};

export function when(e: DatedEntry): string {
  if (e.date != null) return formatDate(e.date);
  if (e.start_date == null) return '';
  if (String(e.end_date) === 'present') return `since ${formatDate(e.start_date)}`;
  return e.end_date != null ? `${formatDate(e.start_date)}–${formatDate(e.end_date)}` : formatDate(e.start_date);
}

// [start, end] years of a dated entry; "present" is the current year
export function span(e: DatedEntry, now = new Date().getFullYear()): [number, number] | undefined {
  const year = (d?: Date) => (d == null ? undefined : String(d) === 'present' ? now : parseInt(String(d), 10));
  const start = year(e.start_date ?? e.date);
  if (start == null || Number.isNaN(start)) return undefined;
  return [start, year(e.end_date) ?? start];
}

function toRow(e: Exclude<Entry, { label: string } | string>): Row {
  const base = { highlights: (('highlights' in e && e.highlights) || []).map(md), items: [] };
  if ('bullet' in e) return { ...base, when: '', title: md(e.bullet) };
  const place = (main: string, loc?: string) => md([main, loc].filter(Boolean).join(', '));
  if ('company' in e)
    return {
      ...base,
      when: when(e),
      title: md(e.position),
      subtitle: place(e.company, e.location),
      summary: e.summary && md(e.summary),
    };
  if ('institution' in e) {
    const title = e.degree && e.degree !== e.area ? `${e.degree} in ${e.area}` : e.area;
    return {
      ...base,
      when: when(e),
      title: md(title),
      subtitle: place(e.institution, e.location),
      summary: e.summary && md(e.summary),
    };
  }
  return {
    ...base,
    when: when(e),
    title: md(e.name),
    subtitle: e.location && md(e.location),
    summary: e.summary && md(e.summary),
  };
}

// plain dated items ("name" + date only) sharing a date are shown as one row with a list
function group(rows: Row[], entries: any[]): Row[] {
  const out: Row[] = [];
  rows.forEach((r, i) => {
    const e = entries[i];
    const plain = typeof e === 'object' && 'name' in e && !e.summary && !e.location && !e.highlights?.length;
    const prev = out[out.length - 1];
    if (plain && prev && prev.items.length && prev.when === r.when) prev.items.push(r.title!);
    else if (plain) out.push({ ...r, title: undefined, items: [r.title!] });
    else out.push(r);
  });
  return out;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

let cache: Cv | undefined;

export function getCv(): Cv {
  if (cache) return cache;
  const file = path.join(CONTENT, 'cv.yaml');
  const { cv } = loadYaml(fs.readFileSync(file, 'utf8')) as { cv: { name: string; sections: Record<string, Entry[]> } };
  const sections = Object.entries(cv.sections).map(([key, entries]) => {
    const title = /[A-Z ]/.test(key) ? key : key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const labels = entries.filter(
      (e): e is { label: string; details: string } => typeof e === 'object' && 'label' in e
    );
    const others = entries.filter((e) => typeof e === 'object' && !('label' in e)) as Exclude<Entry, string>[];
    const texts = entries.filter((e): e is string => typeof e === 'string');
    const rows = [
      ...group(
        others.map((e) => toRow(e as any)),
        others
      ),
      ...texts.map((t) => ({ when: '', title: md(t), highlights: [], items: [] })),
    ];
    return {
      id: slug(title),
      title,
      labels: labels.length ? labels.map((l) => ({ label: md(l.label), details: md(l.details) })) : undefined,
      rows,
    };
  });
  const find = (t: string) => (Object.entries(cv.sections).find(([k]) => k.toLowerCase() === t)?.[1] ?? []) as any[];
  cache = { name: cv.name, sections, experience: find('experience'), education: find('education'), raw: cv.sections };
  return cache;
}

// number of entries in a section, by title (case-insensitive)
export const countEntries = (cv: Cv, title: string) =>
  Object.entries(cv.raw).find(([k]) => k.toLowerCase() === title.toLowerCase())?.[1].length ?? 0;
