import { IndexedSourceFile } from '../engine';

export type SourceMatchStatus = 'matched' | 'ambiguous' | 'missing' | 'none';

export interface SourceMatchResult {
  status: SourceMatchStatus;
  matchedSource?: IndexedSourceFile;
  candidates: IndexedSourceFile[];
  reason: string;
}

function stripExt(name: string): string {
  return name.replace(/\.[^/.\\]+$/, '');
}

function normalizeToken(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || raw;
  return stripExt(base)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function tokenizeWords(raw: string): string[] {
  const base = raw.split(/[/\\]/).pop() || raw;
  return stripExt(base)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function scoreSimilarity(query: string, candidate: IndexedSourceFile): number {
  const qNorm = normalizeToken(query);
  const cNorm = normalizeToken(candidate.name);
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 0.99;

  const maxLen = Math.max(qNorm.length, cNorm.length);
  const levSim = 1 - levenshtein(qNorm, cNorm) / maxLen;

  const qWords = tokenizeWords(query);
  const cWords = tokenizeWords(candidate.name);
  const sharedWords = qWords.filter((w) => cWords.includes(w)).length;
  const wordOverlap =
    qWords.length + cWords.length > 0
      ? (2 * sharedWords) / (qWords.length + cWords.length)
      : 0;

  const substringBonus = cNorm.includes(qNorm) || qNorm.includes(cNorm) ? 0.15 : 0;

  return Math.min(0.98, Math.max(levSim * 0.7 + wordOverlap * 0.3, wordOverlap) + substringBonus);
}

/**
 * Matches an imported cut's `input` against the indexed source files:
 * 1. Exact filename or relativePath
 * 2. Case / extension / punctuation-insensitive match
 * 3. Closest name scoring (never runs against an ambiguous or guessed match)
 */
export function matchInputToSources(
  inputHint: string | undefined,
  sources: IndexedSourceFile[],
): SourceMatchResult {
  const query = (inputHint ?? '').trim();
  if (!query) {
    return {
      status: 'none',
      candidates: [],
      reason: 'No input filename specified.',
    };
  }

  if (sources.length === 0) {
    return {
      status: 'missing',
      candidates: [],
      reason: `No sources loaded yet to match "${query}".`,
    };
  }

  const querySlash = query.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const queryBaseLower = (querySlash.split('/').pop() || querySlash).toLowerCase();

  // Tier 1a: Exact relativePath match (or exact trailing path match when query specifies a folder)
  const relPathMatches = sources.filter((s) => {
    const rel = s.relativePath.replace(/\\/g, '/').toLowerCase();
    return rel === querySlash || (querySlash.includes('/') && rel.endsWith(`/${querySlash}`));
  });
  if (relPathMatches.length === 1) {
    return {
      status: 'matched',
      matchedSource: relPathMatches[0],
      candidates: relPathMatches,
      reason: 'Exact path match',
    };
  }
  if (relPathMatches.length > 1) {
    return {
      status: 'ambiguous',
      candidates: relPathMatches.slice(0, 8),
      reason: `${relPathMatches.length} folders match "${querySlash}". Pick the exact file.`,
    };
  }

  // Tier 1b: Exact basename match
  const exactNameMatches = sources.filter((s) => s.name.toLowerCase() === queryBaseLower);
  if (exactNameMatches.length === 1) {
    return {
      status: 'matched',
      matchedSource: exactNameMatches[0],
      candidates: exactNameMatches,
      reason: 'Exact filename match',
    };
  }
  if (exactNameMatches.length > 1) {
    return {
      status: 'ambiguous',
      candidates: exactNameMatches.slice(0, 8),
      reason: `${exactNameMatches.length} folders contain "${queryBaseLower}". Pick the exact file.`,
    };
  }

  // Tier 2: Case / extension / punctuation-insensitive
  const normQuery = normalizeToken(query);
  if (normQuery) {
    const normMatches = sources.filter((s) => normalizeToken(s.name) === normQuery);
    if (normMatches.length === 1) {
      return {
        status: 'matched',
        matchedSource: normMatches[0],
        candidates: normMatches,
        reason: 'Matched ignoring case, extension, and punctuation',
      };
    }
    if (normMatches.length > 1) {
      return {
        status: 'ambiguous',
        candidates: normMatches.slice(0, 8),
        reason: `Multiple sources match "${query}" after normalization.`,
      };
    }
  }

  // Tier 3: Closest name ranking
  const scored: Array<{ source: IndexedSourceFile; score: number }> = [];
  for (const s of sources) {
    const score = scoreSimilarity(query, s);
    if (score >= 0.48) {
      scored.push({ source: s, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      status: 'missing',
      candidates: [],
      reason: `No source matches "${query}".`,
    };
  }

  const best = scored[0];
  const second = scored[1];
  const clearLead = !second || best.score - second.score >= 0.16;

  // High-confidence unambiguous near match (e.g., typo in 1 character)
  if (best.score >= 0.86 && clearLead) {
    return {
      status: 'matched',
      matchedSource: best.source,
      candidates: scored.slice(0, 5).map((x) => x.source),
      reason: `Closest match (${Math.round(best.score * 100)}%)`,
    };
  }

  return {
    status: 'ambiguous',
    candidates: scored.slice(0, 6).map((x) => x.source),
    reason:
      scored.length > 1
        ? `Closest matches for "${query}" are ambiguous (${Math.round(best.score * 100)}%). Confirm source.`
        : `Low-confidence match (${Math.round(best.score * 100)}%) for "${query}". Confirm source.`,
  };
}
