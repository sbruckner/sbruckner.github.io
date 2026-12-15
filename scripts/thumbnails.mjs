// Paper thumbnails rendered from the PDFs.
//
//   npm run thumbnails              render thumbnails that are missing; for new papers without an entry in
//                                   content/papers/thumbnails.yaml, propose one (largest figure in the first pages)
//   npm run thumbnails -- KEY ...   (re)render these papers
//   npm run thumbnails -- --all     re-render every paper that has an entry
//   npm run thumbnails -- --pick [KEY ...]
//                                   open a page in the browser to choose thumbnails: click a figure of the
//                                   paper, drag a box on one of its pages, or paste/drop any other image
//
// Each entry in content/papers/thumbnails.yaml says which part of which page becomes the thumbnail:
//   Bruckner-2006-EVV: { page: 2, box: [0.69, 0.06, 0.89, 0.22] }
// box is [left, top, right, bottom] as fractions of the page; a box that is not square is centered on white.
// Text of the paper reaching into the box (captions, cut-off lines, body text) is removed; keepText: true keeps it.
// Adjust an entry and re-run the script with that key to change a thumbnail.
// A thumbnail without an entry (e.g. one made from another image with --pick) is never overwritten.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import * as mupdf from 'mupdf';
import sharp from 'sharp';
import { load, dump } from 'js-yaml';
import { z } from 'zod';

const ROOT = process.cwd();
const PAPERS = path.join(ROOT, 'content', 'papers');
const SPECS = path.join(PAPERS, 'thumbnails.yaml');
const BIB = path.join(ROOT, 'content', 'publications.bib');
const SIZE = 1024; // output width and height in pixels
const QUALITY = 90; // WebP quality; thumbnails can always be re-rendered, so lossy is fine
const SEARCH_PAGES = 3; // pages searched for a figure when proposing a new thumbnail
const EXTS = ['webp', 'png', 'jpg', 'jpeg'];
const PORT = 4322;
sharp.cache(false); // keep no files open: Windows cannot replace an open file

const args = process.argv.slice(2);
const all = args.includes('--all');
const pick = args.includes('--pick');
const keys = args.filter((a) => !a.startsWith('--'));

const DEFAULT_HEADER = `# Which part of which PDF page becomes a paper's thumbnail (content/papers/KEY.webp).
# box is [left, top, right, bottom] as fractions of the page. Render with: npm run thumbnails -- KEY
# Easiest way to choose or change one: npm run thumbnails -- --pick KEY
`;
const header = (fs.existsSync(SPECS) && fs.readFileSync(SPECS, 'utf8').match(/^(#.*\n)*/)[0]) || DEFAULT_HEADER;
const fraction = z.number().min(0).max(1);
const entrySchema = z
  .strictObject({
    page: z.int().min(1),
    box: z.tuple([fraction, fraction, fraction, fraction]),
    keepText: z.boolean().optional(), // true: do not remove caption and body text from the thumbnail
  })
  .refine(
    ({ box: [x0, y0, x1, y1] }) => x0 < x1 && y0 < y1,
    'box must be [left, top, right, bottom] with left < right and top < bottom'
  );
const parsed = z
  .record(z.string(), entrySchema)
  .safeParse((fs.existsSync(SPECS) && load(fs.readFileSync(SPECS, 'utf8'))) || {});
if (!parsed.success) {
  console.error(`content/papers/thumbnails.yaml has errors:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}
const specs = parsed.data;

function saveSpecs() {
  const sorted = Object.fromEntries(Object.entries(specs).sort(([a], [b]) => a.localeCompare(b)));
  // spaces inside the braces, as Prettier formats YAML, so saving does not reformat the file
  const body = dump(sorted, { flowLevel: 1, lineWidth: 200 }).replace(/: \{(.*)\}$/gm, ': { $1 }');
  fs.writeFileSync(SPECS, header + body);
}

const round = (v) => Math.round(v * 1e4) / 1e4;
const openPdf = (key) =>
  mupdf.Document.openDocument(fs.readFileSync(path.join(PAPERS, `${key}.pdf`)), 'application/pdf');

/** Raster figures of a page as specs, largest first. */
function figures(doc, i) {
  const page = doc.loadPage(i);
  const [px0, py0, px1, py1] = page.getBounds();
  const [W, H] = [px1 - px0, py1 - py0];
  const { blocks } = JSON.parse(page.toStructuredText('preserve-images').asJSON());
  return blocks
    .filter((b) => b.type === 'image' && b.bbox.w * b.bbox.h >= 0.02 * W * H)
    .sort((a, b) => b.bbox.w * b.bbox.h - a.bbox.w * a.bbox.h)
    .map((b) => ({
      page: i + 1,
      area: (b.bbox.w * b.bbox.h) / (W * H),
      box: [
        (b.bbox.x - px0) / W,
        (b.bbox.y - py0) / H,
        (b.bbox.x + b.bbox.w - px0) / W,
        (b.bbox.y + b.bbox.h - py0) / H,
      ].map((v) => round(Math.min(Math.max(v, 0), 1))),
    }))
    .filter(({ box: [x0, y0, x1, y1] }) => x0 < x1 && y0 < y1);
}

/** The largest raster figure on the first pages, as a spec; undefined if there is none. */
function propose(doc) {
  const found = [];
  for (let i = 0; i < Math.min(SEARCH_PAGES, doc.countPages()); i++) found.push(...figures(doc, i));
  const best = found.sort((a, b) => b.area - a.area)[0];
  return best && { page: best.page, box: best.box };
}

/**
 * Lines of the paper's text (not of the figure) that reach into a box of a page, as rectangles in page coordinates:
 * lines cut off by the box, captions ("Fig. 3", "Table 1"), lines in the body font, and long lines in body-text size.
 */
function strayText(page, [x0, y0, x1, y1]) {
  const lines = JSON.parse(page.toStructuredText('preserve-whitespace').asJSON())
    .blocks.filter((b) => b.type === 'text')
    .flatMap((b) => b.lines);
  // body text: the font and size most of the page's characters have
  const chars = new Map();
  for (const { font, text } of lines) {
    const k = `${font.name}|${font.size}`;
    chars.set(k, (chars.get(k) ?? 0) + text.length);
  }
  const [bodyFont, bodySize] = ([...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '|0').split('|');
  const body = Number(bodySize);
  const slack = 1; // points
  return lines
    .filter(({ bbox: { x, y, w, h } }) => x < x1 && x + w > x0 && y < y1 && y + h > y0)
    .filter(({ bbox: { x, y, w, h }, text, font }) => {
      const cut = x < x0 - slack || x + w > x1 + slack || y < y0 - slack || y + h > y1 + slack;
      const caption = /^\s*(fig(ure)?|table)\.?\s*\d/i.test(text);
      const prose = text.trim().length >= 40 && font.size >= 0.9 * body;
      const bodyText = font.name === bodyFont && Math.abs(font.size - body) < 0.5;
      return cut || caption || prose || bodyText;
    })
    .map(({ bbox: { x, y, w, h } }) => [x - slack, y - slack, x + w + slack, y + h + slack]);
}

/**
 * Renders a box of a page (fractions [left, top, right, bottom]) so that its longer side is `size` pixels.
 * Unless keepText is set, text of the paper that reaches into the box is removed and the white margin it leaves trimmed.
 */
async function renderBox(doc, { page: n, box, keepText }, size) {
  if (n > doc.countPages()) throw new Error(`page ${n} does not exist (the PDF has ${doc.countPages()} pages)`);
  const page = doc.loadPage(n - 1);
  const [px0, py0, px1, py1] = page.getBounds();
  const [W, H] = [px1 - px0, py1 - py0];
  const [x0, y0, x1, y1] = [px0 + box[0] * W, py0 + box[1] * H, px0 + box[2] * W, py0 + box[3] * H];
  const zoom = size / Math.max(x1 - x0, y1 - y0);
  const bbox = [x0, y0, x1, y1].map((v) => Math.round(v * zoom));
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false);
  pixmap.clear(255);
  const device = new mupdf.DrawDevice(mupdf.Matrix.scale(zoom, zoom), pixmap);
  page.run(device, mupdf.Matrix.identity);
  device.close();
  const png = Buffer.from(pixmap.asPNG());
  const stray = keepText ? [] : strayText(page, [x0, y0, x1, y1]);
  if (!stray.length) return png;
  const rects = stray
    .map(([a, b, c, d]) => {
      const [rx, ry] = [a * zoom - bbox[0], b * zoom - bbox[1]];
      return `<rect x="${rx}" y="${ry}" width="${(c - a) * zoom}" height="${(d - b) * zoom}" fill="#fff"/>`;
    })
    .join('');
  const [w, h] = [bbox[2] - bbox[0], bbox[3] - bbox[1]];
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rects}</svg>`);
  const cleaned = await sharp(png)
    .composite([{ input: svg }])
    .png()
    .toBuffer();
  try {
    return await sharp(cleaned).trim({ background: '#ffffff', threshold: 8 }).png().toBuffer();
  } catch {
    return cleaned; // nothing but white is left: keep the box as it is
  }
}

/** A square SIZE×SIZE WebP of an image; a non-square image is centered on white. */
const square = (input) =>
  sharp(input)
    .resize(SIZE, SIZE, { fit: 'contain', background: '#ffffff' })
    .flatten({ background: '#ffffff' })
    .webp({ quality: QUALITY });

/** Replaces the thumbnail of a paper with a new WebP. */
async function write(key, image) {
  const out = path.join(PAPERS, `${key}.webp`);
  await image.toFile(out + '.tmp');
  for (const ext of EXTS) fs.rmSync(path.join(PAPERS, `${key}.${ext}`), { force: true });
  fs.renameSync(out + '.tmp', out);
  return out;
}

const pdfs = fs
  .readdirSync(PAPERS)
  .filter((f) => f.endsWith('.pdf') && !f.endsWith('-Poster.pdf'))
  .map((f) => f.slice(0, -4));
const thumbnailOf = (key) => EXTS.map((ext) => `${key}.${ext}`).find((f) => fs.existsSync(path.join(PAPERS, f)));

if (pick) await picker();
else await batch();

async function batch() {
  let changed = false;
  for (const key of pdfs) {
    const wanted = keys.length ? keys.includes(key) : all ? !!specs[key] : !thumbnailOf(key);
    if (!wanted) continue;
    const doc = openPdf(key);
    if (!specs[key]) {
      const spec = propose(doc);
      if (!spec) {
        console.log(`${key}: no figure found in the first ${SEARCH_PAGES} pages; choose one with --pick ${key}`);
        continue;
      }
      specs[key] = spec;
      changed = true;
      console.log(`${key}: proposed page ${spec.page}, box [${spec.box.join(', ')}]; please check the result`);
    }
    try {
      const out = await write(key, square(await renderBox(doc, specs[key], SIZE)));
      console.log(`${key}: ${path.relative(ROOT, out)}`);
    } catch (e) {
      console.error(`${key}: ${e.message}`);
      process.exitCode = 1;
    }
  }
  for (const key of keys) if (!pdfs.includes(key)) console.log(`${key}: no content/papers/${key}.pdf`);
  if (changed) saveSpecs();
}

/** Title and DOI of each entry, read loosely from the bib file (only to label the picker). */
function bibInfo() {
  const info = {};
  const text = fs.readFileSync(BIB, 'utf8');
  for (const m of text.matchAll(/@\w+\s*\{\s*([^,\s]+),([\s\S]*?)(?=\n@|$)/g)) {
    const field = (name) =>
      m[2]
        .match(new RegExp(`\\b${name}\\s*=\\s*\\{((?:[^{}]|\\{[^{}]*\\})*)\\}`, 'i'))?.[1]
        .replace(/[{}]/g, '')
        .replace(/\s+/g, ' ');
    info[m[1]] = { title: field('title'), doi: field('doi') };
  }
  return info;
}

async function picker() {
  const info = bibInfo();
  const list = (keys.length ? keys.filter((k) => pdfs.includes(k)) : pdfs).sort();
  const docs = new Map();
  const doc = (key) => docs.get(key) ?? docs.set(key, openPdf(key)).get(key);
  const html = () => fs.readFileSync(new URL('./thumbnail-picker.html', import.meta.url));

  async function paper(key) {
    const file = thumbnailOf(key);
    const meta = file ? await sharp(fs.readFileSync(path.join(PAPERS, file))).metadata() : undefined;
    return {
      key,
      ...info[key],
      thumbnail: file && `/file/${file}?v=${fs.statSync(path.join(PAPERS, file)).mtimeMs}`,
      resolution: meta?.width ?? 0,
      spec: specs[key],
    };
  }

  const body = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  const json = (res, data) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const image = (res, buf, type = 'image/png') => {
    res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=3600' });
    res.end(buf);
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const p = url.pathname.split('/').map(decodeURIComponent);
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(html());
      }
      if (p[1] === 'api' && p[2] === 'papers')
        return json(res, { chosen: keys.length > 0, papers: await Promise.all(list.map(paper)) });
      if (!list.includes(p[3] ?? p[2])) {
        if (p[1] === 'file' && /^[\w.-]+$/.test(p[2]) && fs.existsSync(path.join(PAPERS, p[2])))
          return image(
            res,
            fs.readFileSync(path.join(PAPERS, p[2])),
            p[2].endsWith('.pdf') ? 'application/pdf' : `image/${p[2].split('.').pop().replace('jpg', 'jpeg')}`
          );
        res.writeHead(404);
        return res.end();
      }
      const key = p[3];
      if (p[2] === 'paper') {
        const d = doc(key);
        const pages = [];
        const found = [];
        for (let i = 0; i < d.countPages(); i++) {
          const [x0, y0, x1, y1] = d.loadPage(i).getBounds();
          pages.push({ width: x1 - x0, height: y1 - y0 });
          found.push(...figures(d, i));
        }
        return json(res, { ...(await paper(key)), pages, figures: found.slice(0, 40) });
      }
      if (p[2] === 'page') {
        const n = Number(p[4]);
        return image(res, await renderBox(doc(key), { page: n, box: [0, 0, 1, 1], keepText: true }, 1400));
      }
      if (p[2] === 'crop') {
        const spec = entrySchema.parse(JSON.parse(url.searchParams.get('spec')));
        return image(res, await renderBox(doc(key), spec, 360));
      }
      if (p[2] === 'save' && req.method === 'POST') {
        const spec = entrySchema.parse(JSON.parse(await body(req)));
        await write(key, square(await renderBox(doc(key), spec, SIZE)));
        specs[key] = spec;
        saveSpecs();
        console.log(`${key}: page ${spec.page}, box [${spec.box.join(', ')}]`);
        return json(res, await paper(key));
      }
      if (p[2] === 'upload' && req.method === 'POST') {
        // an image from elsewhere, cropped to a box given as fractions of the image
        const box = z.tuple([fraction, fraction, fraction, fraction]).parse(JSON.parse(url.searchParams.get('box')));
        const upright = await sharp(await body(req))
          .rotate()
          .toBuffer();
        const input = sharp(upright);
        const { width: w, height: h } = await input.metadata();
        const [left, top] = [Math.round(box[0] * w), Math.round(box[1] * h)];
        const region = {
          left,
          top,
          width: Math.max(1, Math.round(box[2] * w) - left),
          height: Math.max(1, Math.round(box[3] * h) - top),
        };
        await write(key, square(await input.extract(region).toBuffer()));
        delete specs[key];
        saveSpecs();
        console.log(`${key}: from another image (no entry in thumbnails.yaml, so it is kept as is)`);
        return json(res, await paper(key));
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      console.error(e.message);
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(e.message);
    }
  });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use: is the picker already running?` : e.message);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    const address = `http://127.0.0.1:${PORT}/${keys.length ? `?key=${encodeURIComponent(keys[0])}` : ''}`;
    console.log(`Thumbnail picker: ${address}  (Ctrl+C to stop)`);
    const open = { win32: ['cmd', ['/c', 'start', '', address]], darwin: ['open', [address]] }[process.platform] ?? [
      'xdg-open',
      [address],
    ];
    if (!args.includes('--no-open')) execFile(open[0], open[1], () => {});
  });
}
