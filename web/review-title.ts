import type { PullRequest, Repository } from '../shared/model';

/**
 * The title a new review gets by default: the title of the first chosen PR, without its number.
 * Repositories are taken in the order they are listed; an unknown number gives no suggestion.
 */
export function suggestedReviewTitle(
  repos: Pick<Repository, 'id'>[],
  selection: Record<string, number | null | undefined>,
  prs: Record<string, Pick<PullRequest, 'number' | 'title'>[]>,
) {
  for (const repo of repos) {
    const number = selection[repo.id];
    if (typeof number !== 'number') continue;
    const title = prs[repo.id]?.find((pr) => pr.number === number)?.title.trim();
    if (title) return title;
  }
  return '';
}
