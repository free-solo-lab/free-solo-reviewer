import { describe, expect, it } from 'vitest';
import { suggestedReviewTitle } from '../web/review-title';

const repos = [{ id: 'orders' }, { id: 'payments' }];
const prs = {
  orders: [{ number: 62, title: ' Build apps with in-repo contracts from source ' }],
  payments: [{ number: 7, title: 'Refund by card' }],
};

describe('default review title', () => {
  it('is the title of the first chosen PR without its number', () => {
    expect(suggestedReviewTitle(repos, { orders: 62, payments: 7 }, prs)).toBe(
      'Build apps with in-repo contracts from source',
    );
    expect(suggestedReviewTitle(repos, { orders: null, payments: 7 }, prs)).toBe('Refund by card');
  });
  it('is empty without a chosen PR or for a number missing from the loaded list', () => {
    expect(suggestedReviewTitle(repos, {}, prs)).toBe('');
    expect(suggestedReviewTitle(repos, { orders: null }, prs)).toBe('');
    expect(suggestedReviewTitle(repos, { orders: 99 }, prs)).toBe('');
    expect(suggestedReviewTitle(repos, { orders: 62 }, {})).toBe('');
  });
});
