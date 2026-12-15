// Site settings from content/site.yaml.
import { readValidYaml, getImage } from './content';
import { siteSchema } from './schemas';

const config = readValidYaml('site.yaml', siteSchema);

function image(file: string) {
  const img = getImage(file);
  if (!img) throw new Error(`content/site.yaml: content/${file} does not exist`);
  return img;
}

export const site = {
  ...config,
  logoImage: image(config.logo),
  portraitImage: image(config.portrait),
  // used to highlight your own name in author lists
  self: { last: config.name.split(' ').pop()!, first: config.name.split(' ')[0] },
};

export const nav = [
  { href: '/', label: 'About' },
  { href: '/publications/', label: 'Publications' },
  { href: '/cv/', label: 'CV' },
];

// the group's website, linked from the main navigation
export const group = config.affiliations[0];
