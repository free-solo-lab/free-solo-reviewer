import type { PullRequest } from './model.js';
export interface PullRequestPreview {
  existingPr?: number;
  id: string;
  sessionId: string;
  repoId: string;
  snapshotId: string;
  branch: string;
  base: string;
  title: string;
  body: string;
  /** The GitHub account that opens the pull request; without it, the repository's or the app's. */
  account?: string;
  /** A better name for a branch an earlier version already pushed as reviewer/<branch>-<id>. */
  suggestedBranch?: string;
  files: string[];
  fingerprint: string;
  parent: string;
  state: 'prepared' | 'committed' | 'pushed' | 'uncertain' | 'complete';
  commit?: string;
  pullRequest?: PullRequest;
}
