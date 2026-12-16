# sbruckner.github.io

Personal website of Stefan Bruckner, built with [Astro](https://astro.build) and published to GitHub Pages.

## Updating content

Everything you edit lives in `content/`; the code in `src/` rarely needs to change.

| What                                                     | Where                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| About text                                               | `content/about.md` (Markdown)                                    |
| Name, role, affiliations, profile links, research themes | `content/site.yaml`                                              |
| Portrait and logos                                       | `content/images/` (prefer SVG for logos)                         |
| Publications                                             | `content/publications.bib`                                       |
| Paper PDFs and thumbnails                                | `content/papers/KEY.pdf`, `content/papers/KEY.webp`              |
| Supervised thesis PDFs                                   | `content/theses/`                                                |
| Other linked files (optional)                            | `content/files/`                                                 |
| Old names of renamed PDFs                                | `content/old-pdf-names.yaml`                                     |
| CV                                                       | `content/cv.yaml` ([RenderCV](https://docs.rendercv.com) format) |

All PDFs are published under `/assets/pdf/NAME.pdf` (the URL used by the old site and by Google Scholar),
so file names must be unique across `content/papers`, `content/theses` and `content/files`. When you rename a PDF,
add its old name to `content/old-pdf-names.yaml` so links to it keep working.

### Adding a publication

1. Add the BibTeX entry to `content/publications.bib`. The key is `Lastname-YYYY-ABC`.
2. Put the PDF in `content/papers/KEY.pdf`; it is picked up by name, no BibTeX field is needed.
   A poster goes in `content/papers/KEY-Poster.pdf`.
3. Run `npm run thumbnails`. It proposes a thumbnail from the largest figure in the first pages, renders it from the
   PDF (1024×1024) to `content/papers/KEY.webp` and records the choice in `content/papers/thumbnails.yaml`.
   To choose a different one, run `npm run thumbnails -- --pick KEY`: a page opens in the browser that shows the
   figures and pages of the paper; click a figure or drag a box on a page, or paste/drop any other image (e.g. a
   teaser from a project page or a video frame), then "Use this thumbnail". Without a key it lists all papers
   (by default only those with a low-resolution thumbnail). The entries in `thumbnails.yaml` (`page`, and `box` = [left, top, right, bottom] as
   fractions of the page) can also be edited by hand; then run `npm run thumbnails -- KEY`. A thumbnail without an
   entry (a hand-made `KEY.png`/`KEY.jpg`/`KEY.webp`) is never overwritten.
   Text of the paper that reaches into the chosen region (captions, cut-off lines) is removed automatically; add
   `keepText: true` to an entry to keep it.
4. Optional fields: `video`, `talk`, `code`, `demo` (URLs; `talk` is a recorded presentation, ideally with its start time (`?t=` seconds); `demo` is an interactive demo; `video`, `talk` and `demo` may list several, separated by commas), `supp` (file name in `content/papers` or URL),
   `pdf` (only for an external URL), `selected = {true}` (shown on the home page),
   `note` (an award like "Best Paper Award at …" gets a badge), `replicability` (link to the paper's entry at
   [replicabilitystamp.org](https://www.replicabilitystamp.org/); shows a Graphics Replicability Stamp badge).

Titles are shown in sentence case; protect proper nouns with braces, e.g. `{Drosophila}` or `{ICEVis}`.
Each paper gets its own page at `/publications/KEY/` with Google Scholar metadata, a share image (its thumbnail) and up to
three related papers. These are found automatically: similar wording of title, keywords and abstract, shared co-authors,
keywords, research themes and projects (optional field `project`, comma-separated).
The publications page also has a map view: papers placed by the same text similarity, with words from their keywords
naming the clusters and a year slider. It is laid out at build time (`src/lib/map.ts`). Keywords therefore matter: use
specific, consistently spelled ones (one spelling per topic, e.g. always `narrative visualization`), and broad terms
only where they are the main subject.
Research themes on the home page are assigned automatically from title and keywords (see `content/site.yaml`);
a theme appears once it has at least five papers.

### Updating the CV

Add entries to the matching section in `content/cv.yaml`, for example:

```yaml
Program Committees:
  - name: EuroVis
    date: 2027
```

Entries with the same date are grouped automatically. Sections, entry types and Markdown links are described at
the top of the file. The same file can be turned into a PDF CV with RenderCV: `rendercv render content/cv.yaml`.

### Checks

The build checks `content/site.yaml` and `content/news.yaml` and stops with a message naming the file, the entry and
the problem (e.g. `→ at [0].date: must be a year (2026), month (2026-03) or day (2026-03-14)`); `npm run thumbnails`
does the same for `content/papers/thumbnails.yaml`. `content/cv.yaml` is checked against the RenderCV schema while you
edit it in VS Code (with the YAML extension, which the dev container includes).

## Working locally

Needs only [Node.js](https://nodejs.org/) 24 LTS (on Windows: `winget install OpenJS.NodeJS.LTS`). Once, after cloning:

```sh
npm ci
```

In VS Code, accept the recommended extensions when asked, then use **Terminal → Run Task…**
(**Ctrl+Shift+B** starts the live preview):

| Task                             | Command                   | What it does                                      |
| -------------------------------- | ------------------------- | ------------------------------------------------- |
| Preview site (live)              | `npm start`               | opens the site in the browser, updates on save    |
| Build site                       | `npm run build`           | the production site in `dist/`, as published      |
| Preview built site               | `npm run preview`         | serves `dist/`                                    |
| Thumbnails: render missing       | `npm run thumbnails`      | thumbnails for new papers                         |
| Thumbnails: choose in browser    | `npm run thumbnails:pick` | pick or replace thumbnails (see above)            |
| Thumbnails: choose for one paper | —                         | asks for a citation key                           |
| Format files                     | `npm run format`          | Prettier (files are also formatted when you save) |

The dev container (`.devcontainer/`) is optional; it sets up the same thing without installing Node.js.

## Deployment

Every push to `main` runs `.github/workflows/deploy.yml`: it builds the site and publishes `dist/` to the
`gh-pages` branch, which GitHub Pages serves (Settings → Pages → Deploy from a branch → `gh-pages`, `/ (root)`).
