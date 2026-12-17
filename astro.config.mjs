// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { fileURLToPath } from 'node:url';

/**
 * publications.bib and the YAML files in content/ are read from disk (not imported), so the dev server would not notice
 * when they change; this reloads the page with freshly loaded modules whenever a file in content/ changes.
 * @returns {import('vite').Plugin}
 */
const reloadOnContent = () => ({
  name: 'reload-on-content',
  configureServer(server) {
    const dir = fileURLToPath(new URL('./content/', import.meta.url));
    const norm = (/** @type {string} */ f) => f.replace(/\\/g, '/').toLowerCase();
    server.watcher.add(dir);
    server.watcher.on('change', (file) => {
      if (!norm(file).startsWith(norm(dir))) return;
      for (const env of Object.values(server.environments ?? {})) env.moduleGraph.invalidateAll();
      server.ws.send({ type: 'full-reload' });
    });
  },
});

export default defineConfig({
  site: 'https://sbruckner.github.io',
  integrations: [sitemap()],
  build: { format: 'directory' },
  vite: { plugins: [reloadOnContent()] },
});
