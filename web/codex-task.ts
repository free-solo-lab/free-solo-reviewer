import type { ReviewDraft, Snapshot } from '../shared/model';
import { t } from '../shared/i18n';

/** Folders Codex can work in: local changes, or a PR checked out in the repository. */
export const workingSnapshots = (snapshots: Snapshot[]) =>
  snapshots.filter((snapshot) => snapshot.local || snapshot.pr);

/**
 * A task written to Codex becomes a Codex step of the review, like a task on code lines but
 * without them; it stays in the review's steps and history. Returns the step to run.
 */
export function addCodexTask(
  drafts: ReviewDraft[],
  snapshot: Snapshot | undefined,
  text: string,
  updateDraft: (draft: ReviewDraft) => void,
) {
  const draft = drafts.find((item) => item.snapshotId === snapshot?.id && item.state === 'draft');
  if (!draft)
    throw new Error(t('Open the review of this version first: the task is kept in its draft.'));
  const id = crypto.randomUUID();
  updateDraft({
    ...draft,
    comments: [
      ...draft.comments,
      { id, body: text.trim(), evidence: null, selected: false, forCodex: true },
    ],
  });
  return id;
}
