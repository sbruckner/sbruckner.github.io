// Publishes the PDFs from content/papers, content/theses and content/files at /assets/pdf/NAME.pdf.
import fs from 'node:fs';
import type { APIRoute, GetStaticPaths } from 'astro';
import { publishedFiles } from '../../../lib/content';

export const getStaticPaths = (() =>
  [...publishedFiles()].map(([name, file]) => ({
    params: { name: name.replace(/\.pdf$/i, '') },
    props: { file },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  new Response(fs.readFileSync(props.file as string), { headers: { 'Content-Type': 'application/pdf' } });
