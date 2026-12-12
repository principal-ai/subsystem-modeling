/**
 * Which technologies and providers we hold an official mark for, and how a
 * free-text technology is matched to one.
 *
 * Kept apart from the component that draws a mark so the graph layout, which
 * only needs the match, can be loaded where there is no DOM.
 */

import { bunSvg } from './bun';
import { cloudflareSvg } from './cloudflare';
import { githubSvg } from './github';
import { neonSvg } from './neon';
import { nodeSvg } from './node';
import { reactSvg } from './react';

export interface TechBrand {
  /** Human name, used for the tooltip / accessible label. */
  name: string;
  /** Where the mark was vendored from. */
  source: string;
  /** The official SVG, with its root sized to 100%. */
  svg: string;
  /** Matched against the technology string. First match in `TECH_BRANDS` wins. */
  match: RegExp;
  /**
   * Representative brand hue, for the card border. The dominant colour of the
   * mark, chosen to stay legible as a thin line.
   */
  color: string;
  /**
   * The mark is one colour and takes the text colour of its surface (its SVG
   * fills with `currentColor`). Set for marks whose owner allows only black or
   * white, so a caller knows not to let a state or construct hue tint it.
   */
  monochrome?: boolean;
}

/**
 * Order matters: the first brand whose pattern matches is the one drawn, so
 * put the more specific marks first if two could match the same string.
 */
export const TECH_BRANDS: readonly TechBrand[] = [
  {
    name: 'React',
    source: 'https://react.dev',
    svg: reactSvg,
    match: /\breact\b/i,
    color: '#61dafb',
  },
  {
    name: 'Bun',
    source: 'https://bun.sh/logo.svg',
    svg: bunSvg,
    match: /\bbun\b/i,
    color: '#fbf0df',
  },
  {
    name: 'Node.js',
    source: 'https://nodejs.org/static/logos/nodejsHex.svg',
    svg: nodeSvg,
    // Matches "Node" and "Node.js"; "Electrobun" has no word boundary before
    // "bun" and never reaches here.
    match: /\bnode(\.js)?\b/i,
    color: '#5fa04e',
  },
];

/** The official mark for a technology string, or undefined when we hold none. */
export function technologyBrand(technology: string | undefined): TechBrand | undefined {
  if (!technology) return undefined;
  return TECH_BRANDS.find((brand) => brand.match.test(technology));
}

/**
 * A hosting provider's mark — where a container is deployed, as opposed to
 * what it is built with. Kept out of `TECH_BRANDS` on purpose: "built with
 * Bun" and "runs on Cloudflare" are different facts drawn in different slots,
 * and a provider is matched by its exact id, not by scanning free text.
 */
export interface ProviderBrand extends Omit<TechBrand, 'match'> {
  /** The provider id a deployment carries, lowercase: `cloudflare`. */
  provider: string;
}

export const PROVIDER_BRANDS: readonly ProviderBrand[] = [
  {
    provider: 'cloudflare',
    name: 'Cloudflare',
    source: 'https://www.cloudflare.com/img/logo-web-badges/cf-logo-on-white-bg.svg',
    svg: cloudflareSvg,
    color: '#f48220',
  },
  {
    provider: 'neon',
    name: 'Neon',
    source: 'https://neon.com/brand/neon-logomark-dark-color.svg',
    svg: neonSvg,
    color: '#34d59a',
  },
  {
    provider: 'github',
    name: 'GitHub',
    source: 'https://github.com/primer/octicons/blob/main/icons/mark-github-24.svg',
    svg: githubSvg,
    // The mark has no hue of its own; this neutral is GitHub's own muted grey.
    color: '#8b949e',
    monochrome: true,
  },
];

/** The official mark for a provider id, or undefined when we hold none. */
export function providerBrand(provider: string | undefined): ProviderBrand | undefined {
  if (!provider) return undefined;
  const id = provider.toLowerCase();
  return PROVIDER_BRANDS.find((brand) => brand.provider === id);
}
