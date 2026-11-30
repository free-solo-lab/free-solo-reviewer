import { inAllLanguages } from './i18n.js';

const suffixes = inAllLanguages('{0}: partial syntax parse').map((text) => text.replace('{0}', ''));

/** The file a note of the local parser is about, in whatever language it was written. */
export function parserGapPath(gap: string) {
  const suffix = suffixes.find((end) => gap.endsWith(end));
  return suffix ? gap.slice(0, -suffix.length) : undefined;
}

/**
 * Replaces the parser notes an analysis saved with those of its current indexes, so a review
 * indexed again by a newer parser stops reporting files it now reads in full. True when changed.
 */
export function refreshParserGaps(result: { gaps: string[]; indexes: { errors: string[] }[] }) {
  if (!result.indexes.length) return false;
  const gaps = [
    ...result.gaps.filter((gap) => parserGapPath(gap) === undefined),
    ...new Set(result.indexes.flatMap((index) => index.errors)),
  ];
  if (gaps.join('\n') === result.gaps.join('\n')) return false;
  result.gaps = gaps;
  return true;
}
