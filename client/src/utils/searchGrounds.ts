/**
 * @file searchGrounds.ts
 * @description Normalized multi-token search helpers for filtering sports grounds by name/address with all-sports fallback.
 */
import { SportType } from '../types';

export interface SearchableGround {
  id: string;
  title?: string;
  name?: string;
  address?: string;
}

export interface GroundSearchResult<T extends SearchableGround> {
  tokens: string[];
  matches: T[];
  isFallbackAllSports: boolean;
}

/**
 * Normalizes text for resilient search matching:
 * lowercases, maps `ё` -> `е`, removes punctuation (`№`, `#`, `.`, `,`, `-`, quotes, parens), and collapses spaces.
 */
export function normalizeSearchText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[№#.,\-"«»()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  return norm ? norm.split(' ') : [];
}

export function matchesGroundQuery(ground: Pick<SearchableGround, 'title' | 'name' | 'address'>, query: string): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(`${ground.title || ground.name || ''} ${ground.address || ''}`);
  return tokens.every((token) => haystack.includes(token));
}

export function searchGroundsWithFallback<T extends SearchableGround>(params: {
  query: string;
  filteredVenues: T[];
  cityVenues: T[];
  activeSport: SportType;
}): GroundSearchResult<T> {
  const { query, filteredVenues, cityVenues, activeSport } = params;
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) {
    return { tokens: [], matches: [], isFallbackAllSports: false };
  }

  const directMatches = filteredVenues.filter((v) => matchesGroundQuery(v, query));
  if (directMatches.length > 0) {
    return { tokens, matches: directMatches, isFallbackAllSports: false };
  }

  if (activeSport !== 'all') {
    const fallbackMatches = cityVenues.filter((v) => matchesGroundQuery(v, query));
    if (fallbackMatches.length > 0) {
      return { tokens, matches: fallbackMatches, isFallbackAllSports: true };
    }
  }

  return { tokens, matches: [], isFallbackAllSports: false };
}
