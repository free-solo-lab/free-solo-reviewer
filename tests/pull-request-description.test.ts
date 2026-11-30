import { expect, it } from 'vitest';
import { pullRequestDescription } from '../shared/review-description';

it('takes only what was done from the review description', () => {
  expect(
    pullRequestDescription(
      '### Summary\nCard tokens are shown.\nOld rows keep working.\n### Notable\n- Parsing\n### Needs checking\n- Real data',
    ),
  ).toBe('Card tokens are shown.\nOld rows keep working.');
  expect(pullRequestDescription('Intro line.\n### Needs checking\n- Risk')).toBe('Intro line.');
  expect(pullRequestDescription('Plain text only.')).toBe('Plain text only.');
});
