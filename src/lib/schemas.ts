// What the YAML files in content/ may contain. The build stops with a clear message if a file doesn't match.
import { z } from 'zod';

const url = z.string().regex(/^(https?:\/\/|mailto:)/, 'must start with https://, http:// or mailto:');
const image = z.string().regex(/^images\/.+\.(svg|png|jpe?g|webp)$/, 'must be a file in content/images/');

export const siteSchema = z.strictObject({
  name: z.string().min(1),
  role: z.string().min(1),
  description: z.string().min(1),
  affiliations: z.array(z.strictObject({ name: z.string().min(1), url })).min(1),
  logo: image,
  portrait: image,
  links: z.array(
    z.strictObject({
      label: z.string().min(1),
      url,
      icon: z.string().regex(/^[a-z-]+:[a-z0-9-]+$/, 'must look like "mdi:email-outline"'),
    })
  ),
  themes: z.array(
    z.strictObject({
      name: z.string().min(1),
      description: z.string().optional(),
      terms: z.array(z.string().min(1)).min(1),
    })
  ),
});

/** 2026, "2026-03", "2026-03-14" (YAML reads the last one as a date) */
const date = z.union([
  z.int().min(1900).max(2100),
  z
    .string()
    .regex(/^\d{4}(-(0?[1-9]|1[0-2])(-\d{1,2})?)?$/, 'must be a year (2026), month (2026-03) or day (2026-03-14)'),
  z.date(),
]);

export const newsSchema = z
  .array(z.strictObject({ date, text: z.string().min(1) }))
  .nullable()
  .transform((items) => items ?? []);
