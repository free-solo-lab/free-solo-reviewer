import { expect, it } from 'vitest';
import { refreshParserGaps } from '../shared/parser-gaps';

it('replaces saved parser notes with those of the current indexes and keeps other notes', () => {
  const result = {
    gaps: ['A.kt: partial syntax parse', 'Codex: no contract', 'B.kt: partial syntax parse'],
    indexes: [{ errors: ['B.kt: partial syntax parse'] }, { errors: [] }],
  };
  expect(refreshParserGaps(result)).toBe(true);
  expect(result.gaps).toEqual(['Codex: no contract', 'B.kt: partial syntax parse']);
  expect(refreshParserGaps(result)).toBe(false);
});

it('leaves a result without indexes as it is', () => {
  const result = { gaps: ['A.kt: partial syntax parse'], indexes: [] };
  expect(refreshParserGaps(result)).toBe(false);
  expect(result.gaps).toEqual(['A.kt: partial syntax parse']);
});
