import type { Json } from '@/types/database';

/**
 * `projects.brand_config` is content-only and guest-readable (migration 003).
 * Colors, fonts and radii belong to the design tokens, never here.
 */
export interface BrandConfig {
  coupleNames: string | null;
  monogram: string | null;
  tagline: string | null;
  hashtag: string | null;
}

export const BRAND_LIMITS = { coupleNames: 80, monogram: 8, tagline: 140, hashtag: 40 } as const;

const EMPTY_BRAND: BrandConfig = { coupleNames: null, monogram: null, tagline: null, hashtag: null };

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Safe narrowing of the jsonb column: unknown shapes degrade to "no branding". */
export function parseBrandConfig(json: Json | null | undefined): BrandConfig {
  if (json === null || json === undefined || typeof json !== 'object' || Array.isArray(json)) {
    return { ...EMPTY_BRAND };
  }
  return {
    coupleNames: cleanText(json['couple_names'], BRAND_LIMITS.coupleNames),
    monogram: cleanText(json['monogram'], BRAND_LIMITS.monogram),
    tagline: cleanText(json['tagline'], BRAND_LIMITS.tagline),
    hashtag: cleanText(json['hashtag'], BRAND_LIMITS.hashtag),
  };
}

/** Monogram to show: the configured one, else initials of the couple names ("A & B"), else of the project name. */
export function monogramFor(brand: BrandConfig, fallbackName: string): string {
  if (brand.monogram) return brand.monogram;
  const source = brand.coupleNames ?? fallbackName;
  const initials = source
    .split(/\s*(?:&|\+|,|\band\b)\s*/i)
    .map((part) => part.trim().charAt(0).toUpperCase())
    .filter(Boolean)
    .slice(0, 2);
  return initials.join('&').slice(0, BRAND_LIMITS.monogram);
}

/** Inverse of parseBrandConfig for saving: empty fields are omitted. */
export function brandConfigToJson(brand: BrandConfig): { [key: string]: string } {
  const out: { [key: string]: string } = {};
  const couple = cleanText(brand.coupleNames, BRAND_LIMITS.coupleNames);
  const monogram = cleanText(brand.monogram, BRAND_LIMITS.monogram);
  const tagline = cleanText(brand.tagline, BRAND_LIMITS.tagline);
  const hashtag = cleanText(brand.hashtag, BRAND_LIMITS.hashtag);
  if (couple) out['couple_names'] = couple;
  if (monogram) out['monogram'] = monogram;
  if (tagline) out['tagline'] = tagline;
  if (hashtag) out['hashtag'] = hashtag;
  return out;
}
