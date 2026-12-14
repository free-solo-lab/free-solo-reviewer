import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ReviewDraft, ReviewRevision, ReviewSession } from '../../shared/model';
import { api } from '../api';
import {
  cacheDrafts,
  clearDraftCache,
  currentDrafts,
  restoreDrafts,
  resyncDrafts,
  DraftSaveQueue,
} from '../draft-cache';
import { t } from '../../shared/i18n';

/** Review drafts of the open session, saved shortly after each change and backed up locally. */
export function useDrafts({
  sessionData,
  reviewVersion,
  liveSession,
  setError,
}: {
  sessionData: ReviewSession | null;
  reviewVersion: ReviewRevision | undefined;
  liveSession: MutableRefObject<string | null>;
  setError: (message: string) => void;
}) {
  const [drafts, setDrafts] = useState<ReviewDraft[]>([]),
    [dirty, setDirty] = useState(false);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const draftRevision = useRef(0);
  const draftSaveQueue = useRef(new DraftSaveQueue());
  const snapshotKey =
    sessionData?.snapshots.map((snapshot) => `${snapshot.id}:${snapshot.headSha}`).join(',') ?? '';
  // Read at save time: a save started from an older render must not use replaced snapshots.
  const snapshotIds = useRef<string[]>([]);
  snapshotIds.current = sessionData?.snapshots.map((snapshot) => snapshot.id) ?? [];
  const heads = new Map(sessionData?.snapshots.map((s) => [s.id, s.headSha]));
  // New commits (from GitHub or a Codex fix) replace the snapshots and the server moves their
  // drafts along; drafts of the replaced snapshots are reloaded instead of saved to them. Pushed
  // code that is already under review keeps its snapshot, on the pushed commit.
  useEffect(() => {
    if (!sessionData) return;
    const id = sessionData.id;
    if (
      draftsRef.current.every(
        (draft) =>
          heads.has(draft.snapshotId) &&
          (draft.state !== 'draft' || heads.get(draft.snapshotId) === draft.headSha),
      )
    )
      return;
    let active = true;
    const replace = (next: ReviewDraft[], keepDirty: boolean) => {
      if (!active || liveSession.current !== id) return;
      draftRevision.current++;
      draftsRef.current = next;
      setDrafts(next);
      setDirty((value) => value && keepDirty);
    };
    api<ReviewDraft[]>(`/sessions/${id}/drafts`)
      .then((remote) => {
        const { drafts: next, kept } = resyncDrafts(draftsRef.current, remote);
        replace(next, kept);
      })
      .catch(() =>
        replace(
          currentDrafts(draftsRef.current, snapshotIds.current).map((draft) =>
            draft.state === 'draft' ? { ...draft, headSha: heads.get(draft.snapshotId)! } : draft,
          ),
          true,
        ),
      );
    return () => {
      active = false;
    };
  }, [sessionData?.id, snapshotKey]);
  useEffect(() => {
    const listener = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', listener);
    return () => window.removeEventListener('beforeunload', listener);
  }, [dirty]);
  useEffect(() => {
    if (!dirty || !sessionData) return;
    const timer = window.setTimeout(() => {
      void saveDrafts().catch((error) =>
        setError(t('Could not save the draft: {0}', error.message)),
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [drafts, dirty, sessionData?.id]);
  async function saveDrafts() {
    if (!sessionData) return;
    const id = sessionData.id,
      values = draftsRef.current,
      revision = draftRevision.current;
    return draftSaveQueue.current.enqueue(async () => {
      const saved: ReviewDraft[] = [];
      for (const draft of currentDrafts(values, snapshotIds.current)) {
        saved.push(
          draft.state === 'draft'
            ? await api<ReviewDraft>(`/sessions/${id}/drafts/${draft.snapshotId}`, 'PUT', draft)
            : draft,
        );
      }
      // A slow response must never replace comments typed during the request.
      if (liveSession.current === id && draftRevision.current === revision) {
        draftsRef.current = saved;
        setDrafts(saved);
        setDirty(false);
        try {
          clearDraftCache(id);
        } catch {
          /* Server copy is already durable. */
        }
      }
      return saved;
    });
  }
  function updateDraft(draft: ReviewDraft) {
    if (
      reviewVersion &&
      !sessionData?.snapshots.some((snapshot) => snapshot.id === draft.snapshotId)
    )
      return;
    const next = draftsRef.current.map((d) => (d.snapshotId === draft.snapshotId ? draft : d));
    draftRevision.current++;
    draftsRef.current = next;
    if (sessionData) {
      try {
        cacheDrafts(sessionData.id, next);
      } catch {
        setError(
          t(
            'Browser backup is unavailable. Wait until the draft is saved before reloading the page.',
          ),
        );
      }
    }
    setDrafts(next);
    setDirty(true);
  }
  /** Server drafts of a freshly opened session, with unsaved local edits recovered. */
  function resetDrafts(sessionId: string, server: ReviewDraft[]) {
    const restored = restoreDrafts(sessionId, server);
    draftRevision.current++;
    draftsRef.current = restored.drafts;
    setDrafts(restored.drafts);
    setDirty(restored.recovered);
  }
  function clearDrafts() {
    setDrafts([]);
    setDirty(false);
  }
  return { drafts, setDrafts, dirty, saveDrafts, updateDraft, resetDrafts, clearDrafts };
}
