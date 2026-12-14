import { describe, expect, it } from 'vitest';
import { addCodexTask, workingSnapshots } from '../web/codex-task';
import type { ReviewDraft, Snapshot } from '../shared/model';

const snapshot = { id: 'snap', repoId: 'repo', pr: { number: 76 } } as unknown as Snapshot;
const draft: ReviewDraft = {
  sessionId: 'session',
  snapshotId: 'snap',
  headSha: 'sha',
  body: '',
  action: 'COMMENT',
  comments: [],
  state: 'draft',
  attempt: null,
  submission: null,
};

describe('a task written to Codex in the console or the Codex window', () => {
  it('becomes a Codex step of the review draft without code lines', () => {
    let saved: ReviewDraft | undefined;
    const id = addCodexTask([draft], snapshot, '  Это повлияет на производительность? ', (d) => {
      saved = d;
    });
    expect(saved?.comments).toEqual([
      {
        id,
        body: 'Это повлияет на производительность?',
        evidence: null,
        selected: false,
        forCodex: true,
      },
    ]);
  });
  it('needs the open draft of the working version', () => {
    expect(() =>
      addCodexTask([{ ...draft, state: 'submitted' }], snapshot, 'task', () => {}),
    ).toThrow();
    expect(() => addCodexTask([draft], undefined, 'task', () => {})).toThrow();
  });
  it('works only in folders Codex can edit', () => {
    const context = { id: 'ctx', repoId: 'other', pr: null } as unknown as Snapshot;
    expect(workingSnapshots([context, snapshot])).toEqual([snapshot]);
  });
});
