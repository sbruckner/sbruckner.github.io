// Access to the content/ folder: site settings, images, and downloadable files.
import fs from 'node:fs';
import path from 'node:path';
import { load as loadYaml } from 'js-yaml';
import type { ImageMetadata } from 'astro';
import { z } from 'zod';

export const CONTENT = path.join(process.cwd(), 'content');

// Folders whose PDFs are published, and the URL they are published under.
// The URL is kept from the old site so existing links (e.g. from Google Scholar) keep working.
export const FILE_DIRS = ['papers', 'theses', 'files'];
export const FILE_URL = '/assets/pdf';

export const readContent = (file: string) => fs.readFileSync(path.join(CONTENT, file), 'utf8');
export const readYaml = <T>(file: string) => loadYaml(readContent(file)) as T;

/** Reads a YAML file from content/ and checks it against a schema; stops the build with a readable message if not. */
export function readValidYaml<S extends z.ZodType>(file: string, schema: S): z.output<S> {
  let data: unknown;
  try {
    data = loadYaml(readContent(file));
  } catch (e) {
    throw new Error(`content/${file} is not valid YAML:\n${(e as Error).message}`);
  }
  const result = schema.safeParse(data);
  if (!result.success) throw new Error(`content/${file} has errors:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/** URL of a published file (e.g. "papers/X.pdf" -> "/assets/pdf/X.pdf"), if it exists. */
export function fileUrl(relative: string): string | undefined {
  return fs.existsSync(path.join(CONTENT, relative)) ? `${FILE_URL}/${path.basename(relative)}` : undefined;
}

// old file names that are still linked from elsewhere: old name -> current name (both without .pdf)
const OLD_NAMES = 'old-pdf-names.yaml';
const oldNamesSchema = z
  .record(z.string().regex(/^[\w.-]+$/, 'must be a file name without .pdf'), z.string())
  .nullable();

/** All published files by name, e.g. "X.pdf" -> absolute path. */
export function publishedFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const dir of FILE_DIRS) {
    if (!fs.existsSync(path.join(CONTENT, dir))) continue;
    for (const name of fs.readdirSync(path.join(CONTENT, dir))) {
      if (!name.toLowerCase().endsWith('.pdf')) continue;
      if (files.has(name)) throw new Error(`Duplicate file name in content/: ${name}`);
      files.set(name, path.join(CONTENT, dir, name));
    }
  }
  const old = fs.existsSync(path.join(CONTENT, OLD_NAMES)) ? readValidYaml(OLD_NAMES, oldNamesSchema) : null;
  for (const [from, to] of Object.entries(old ?? {})) {
    const file = files.get(`${to}.pdf`);
    if (!file) throw new Error(`content/${OLD_NAMES}: ${from}: there is no file ${to}.pdf in content/`);
    if (files.has(`${from}.pdf`)) throw new Error(`content/${OLD_NAMES}: ${from}.pdf still exists in content/`);
    files.set(`${from}.pdf`, file);
  }
  return files;
}

// all images in content/, keyed by their path relative to content/ (e.g. "papers/X.png")
const images = import.meta.glob<ImageMetadata>('/content/**/*.{png,jpg,jpeg,webp,svg}', {
  eager: true,
  import: 'default',
});
const imageMap = new Map(Object.entries(images).map(([p, img]) => [p.replace(/^\/content\//, ''), img]));

export const getImage = (relative?: string) => (relative ? imageMap.get(relative) : undefined);

/** Thumbnail of a paper: content/papers/KEY.png (or .jpg/.webp). */
export const getThumbnail = (key: string) =>
  ['png', 'jpg', 'jpeg', 'webp'].map((ext) => imageMap.get(`papers/${key}.${ext}`)).find(Boolean);
