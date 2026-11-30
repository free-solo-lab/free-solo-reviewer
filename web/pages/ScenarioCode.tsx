import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type {
  ChangedFile,
  Evidence,
  IndexedMethod,
  ReviewSession,
  Scenario,
  Snapshot,
  SourceIndex,
} from '../../shared/model';
import { useViewedMethodGroup } from '../useViewedMethods';
import { DiffStat } from '../components';
import { Icon } from '../icons';
import { SqlButton } from '../workspace/SqlButton';
import { isQueryMethod } from '../../shared/sql-coverage';
import { overlaps } from '../../shared/sequence';
import {
  changeCodeEntries,
  scenarioCodeEntries,
  type ScenarioCodeEntry,
} from '../../shared/scenario-code';
import { loadNavigationIndex } from '../sessions';
import { WorkspaceContext, useWorkspace } from '../workspace/state';
import { useSourceViewer } from '../workspace/useSourceViewer';
import { SourcePanel } from '../workspace/SourcePanel';
import styles from './ScenarioCode.module.css';
import { PageActions } from '../layout/PageActions';
import { errorMessage } from '../../shared/errors';
import { t } from '../../shared/i18n';

const noIndexes: SourceIndex[] = [];

export function ScenarioCode({
  scenario,
  views,
  current = false,
}: {
  scenario: Scenario;
  views: ReactNode;
  current?: boolean;
}) {
  return (
    <section className="overview-workspace" aria-label={t('Scenario code')}>
      {/* The scenario's title is its open card in the menu; the switch sits in the top bar. */}
      <PageActions>{views}</PageActions>
      <CodeFlow
        entries={(snapshots, indexes) => scenarioCodeEntries(scenario, snapshots, indexes)}
        dependency={scenario}
        current={current}
        loading={t('Loading the scenario code…')}
        empty={t('This PR version has no code changes in the selected scenario.')}
      />
    </section>
  );
}

/** The code of every change of the review, beside its description in the menu. */
export function ChangesCode({ title, current = false }: { title: string; current?: boolean }) {
  return (
    <section className="overview-workspace" aria-label={title}>
      <CodeFlow
        entries={(snapshots, indexes) => changeCodeEntries(snapshots, indexes)}
        dependency="changes"
        current={current}
        loading={t('Loading the code of the changes…')}
        empty={t('This version has no code changes.')}
      />
    </section>
  );
}

/** The navigation indexes of every snapshot of a review, loaded once and shared by its views. */
export function useNavigationIndexes(session: ReviewSession | null | undefined) {
  const [loaded, setLoaded] = useState<{
    version: string;
    indexes: SourceIndex[];
    errors: string[];
  }>();
  const version = session?.snapshots.map((snapshot) => snapshot.id).join(',') ?? '';
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const jobs = session.snapshots.flatMap((snapshot) => [
      loadNavigationIndex(session.id, snapshot.id, 'head'),
      ...(snapshot.files.some((file) => file.removedLines.length > 0)
        ? [loadNavigationIndex(session.id, snapshot.id, 'base')]
        : []),
    ]);
    void Promise.allSettled(jobs).then((results) => {
      if (cancelled) return;
      setLoaded({
        version,
        indexes: results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
        errors: results.some((result) => result.status === 'rejected')
          ? [t('Part of the local index could not be loaded. Available fragments are shown.')]
          : [],
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session?.id, version]);
  const current = loaded?.version === version ? loaded : undefined;
  return { indexes: current?.indexes, errors: current?.errors ?? [], version };
}

/** The methods of code fragments that carry a viewed mark. */
export function markTargets(entries: ScenarioCodeEntry[], snapshots: Snapshot[]) {
  return entries.flatMap((entry) => {
    const snapshot = snapshots.find((item) => item.repoId === entry.evidence.repoId);
    // Removed-only methods of a comparison open in the saved review; they keep their own mark.
    return snapshot && !(entry.evidence.side === 'base' && snapshot.reviewBase)
      ? [{ snapshot, evidence: entry.evidence }]
      : [];
  });
}

/**
 * Code fragments of one item, one block per method, with diff, comments and navigation.
 * `current` shows the latest PR version while an older review is open.
 */
export function CodeFlow({
  entries: select,
  dependency,
  current = false,
  requiresIndex = true,
  loading,
  empty,
}: {
  entries: (snapshots: Snapshot[], indexes: SourceIndex[]) => ScenarioCodeEntry[];
  /** The item the fragments belong to; they are selected again when it changes. */
  dependency: unknown;
  current?: boolean;
  requiresIndex?: boolean;
  loading: string;
  empty: string;
}) {
  const workspace = useWorkspace();
  const session = current ? workspace.sessionData : workspace.session;
  const navigation = useNavigationIndexes(requiresIndex ? session : undefined);
  const indexes = requiresIndex ? navigation.indexes : noIndexes;
  const version = requiresIndex
    ? navigation.version
    : (session?.snapshots.map((snapshot) => snapshot.id).join(',') ?? '');
  const entries = useMemo(
    () => (indexes ? select(session?.snapshots ?? [], indexes) : []),
    [dependency, indexes, version],
  );
  // The methods of one file make one block; the code between them stays folded inside it.
  const files = useMemo(() => fileBlocks(entries), [entries]);
  return (
    <div className={styles.flow}>
      {!indexes ? (
        <p className={styles.empty}>{loading}</p>
      ) : (
        <>
          {navigation.errors.map((error) => (
            <p role="alert" className={styles.empty} key={error}>
              {error}
            </p>
          ))}
          {!entries.length && <p className={styles.empty}>{empty}</p>}
          {files.map((entry, index) => (
            <ScenarioCodeBlock
              key={`${version}:${entry.id}`}
              entry={entry}
              ordinal={index + 1}
              current={current}
              queries={blockQueries(entry, indexes ?? [])}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** One file of a code flow: its methods' ranges shown together, and the methods themselves. */
export type FileBlock = ScenarioCodeEntry & { methods: ScenarioCodeEntry[] };
/** Entries grouped by file, in the order their first method appears in the flow. */
export function fileBlocks(entries: ScenarioCodeEntry[]): FileBlock[] {
  const files = new Map<string, FileBlock>();
  for (const entry of entries) {
    const key = `${entry.evidence.repoId}:${entry.evidence.side}:${entry.evidence.path}`;
    const file = files.get(key);
    if (!file) files.set(key, { ...entry, ranges: [...entry.ranges], methods: [entry] });
    else {
      file.ranges.push(...entry.ranges);
      file.label = `${file.label}, ${entry.label}`;
      file.methods.push(entry);
    }
  }
  return [...files.values()];
}

/** Lines added and removed inside the ranges shown, as GitHub counts a file. */
export function rangeStat(file: ChangedFile | undefined, ranges: Evidence[]) {
  const count = (lines: number[], side: Evidence['side']) =>
    new Set(
      lines.filter((line) =>
        ranges.some(
          (range) => range.side === side && line >= range.startLine && line <= range.endLine,
        ),
      ),
    ).size;
  return {
    added: count(file?.addedLines ?? [], 'head'),
    removed: count(file?.removedLines ?? [], 'base'),
  };
}

/** The query methods among a block's methods, whose SQL the side panel shows. */
export function blockQueries(block: FileBlock, indexes: SourceIndex[]): IndexedMethod[] {
  return indexes
    .flatMap((index) => index.methods)
    .filter(
      (method) =>
        block.methods.some((entry) => overlaps(entry.evidence, method.evidence)) &&
        isQueryMethod(method),
    );
}

function ScenarioCodeBlock({
  entry,
  ordinal,
  current,
  queries,
}: {
  entry: FileBlock;
  ordinal: number;
  current: boolean;
  queries: IndexedMethod[];
}) {
  const workspace = useWorkspace();
  const [error, setError] = useState('');
  const viewer = useSourceViewer({
    session: current ? workspace.sessionData : workspace.session,
    sessionData: workspace.sessionData,
    reviewVersion: current ? undefined : workspace.reviewVersion,
    liveSession: workspace.liveSession,
    drafts: workspace.drafts,
    tab: workspace.tab,
    setRevisionId: workspace.setRevisionId,
    onFile: () => {},
    task: async (_label, run) => {
      try {
        setError('');
        await run();
      } catch (error) {
        setError(errorMessage(error));
      }
    },
    shared: { fileViews: workspace.fileViews, reviewDiscussion: workspace.reviewDiscussion },
  });
  useEffect(() => {
    void viewer.openSource(entry.evidence).then(() => viewer.setDefinitionPicker(null));
  }, [entry.id, current]);
  // The methods are listed in the code below, so the heading names only the class.
  const className = entry.evidence.path
    .split('/')
    .pop()!
    .replace(/\.(java|kt)$/, '');
  const session = current ? workspace.sessionData : workspace.session;
  const snapshot = session?.snapshots.find((item) => item.repoId === entry.evidence.repoId);
  const changed = snapshot?.files.find((file) =>
    entry.evidence.side === 'head'
      ? file.path === entry.evidence.path
      : (file.oldPath ?? file.path) === entry.evidence.path,
  );
  // Marking the file viewed marks each of the scenario's methods in it, as the menu counts.
  const marks = useViewedMethodGroup(
    workspace.sessionData?.id,
    useMemo(() => markTargets(entry.methods, session?.snapshots ?? []), [entry, session]),
  );
  // A file without parsed methods, such as a template or a component in TypeScript, is marked
  // viewed as a whole, the same mark "Code and review" shows.
  const fileMark =
    marks.total === 0 &&
    !!workspace.fileViews &&
    !!snapshot &&
    !!changed &&
    !(entry.evidence.side === 'base' && snapshot.reviewBase);
  const fileViewed = fileMark && workspace.fileViews.isViewed(snapshot!, entry.evidence.path);
  const viewed = marks.total > 0 ? marks.viewed === marks.total : fileViewed;
  // Like a viewed file on GitHub, a viewed block folds to its heading until opened again.
  const [opened, setOpened] = useState(false);
  const folded = viewed && !opened;
  return (
    <article className={styles.block} aria-label={entry.label}>
      <div className={styles.heading}>
        <button
          className={styles.toggle}
          aria-expanded={!folded}
          aria-label={folded ? t('Show the code') : t('Hide the code')}
          onClick={() => setOpened(folded)}
          disabled={!viewed}
        >
          <Icon name={folded ? 'chevronRight' : 'chevronDown'} size={14} />
        </button>
        <span>{ordinal}</span>
        <h3 title={entry.label}>{className}</h3>
        <button
          className="text-button"
          onClick={() => void workspace.openSource(entry.evidence, current ? 'current' : undefined)}
        >
          {t('Whole file')}
        </button>
        <span className={styles.spacer} />
        {snapshot && (
          <SqlButton
            methods={queries}
            onOpen={(method) =>
              workspace.setSqlTarget({
                evidence: method.evidence,
                snapshotId: snapshot.id,
                versionId: current ? 'current' : (workspace.reviewVersion?.id ?? 'current'),
              })
            }
          />
        )}
        <DiffStat {...rangeStat(changed, entry.ranges)} />
        {marks.total > 0 && (
          <label className="source-method-viewed">
            <input
              type="checkbox"
              aria-label={t('{0}: viewed', className)}
              checked={viewed}
              ref={(input) => {
                if (input) input.indeterminate = marks.viewed > 0 && !viewed;
              }}
              disabled={marks.saving || marks.loading}
              onChange={(event) => {
                setOpened(false);
                void marks.setViewed(event.target.checked);
              }}
            />
            {t('Viewed')}
          </label>
        )}
        {fileMark && (
          <label className="source-method-viewed">
            <input
              type="checkbox"
              aria-label={t('{0}: viewed', className)}
              checked={fileViewed}
              disabled={
                workspace.fileViews.loading ||
                workspace.fileViews.isPending(snapshot!, entry.evidence.path)
              }
              onChange={(event) => {
                setOpened(false);
                void workspace.fileViews.setViewed(
                  snapshot!,
                  entry.evidence.path,
                  event.target.checked,
                );
              }}
            />
            {t('Viewed')}
          </label>
        )}
      </div>
      {marks.error && (
        <p className={styles.empty} role="alert">
          {marks.error}
        </p>
      )}
      {folded ? null : error ? (
        <p className={styles.empty} role="alert">
          {error}
        </p>
      ) : !viewer.source ? (
        <p className={styles.empty}>{t('Loading the fragment…')}</p>
      ) : (
        <WorkspaceContext.Provider
          value={{
            ...workspace,
            ...viewer,
            followDefinition: (link) => {
              if (link.targets[0])
                void workspace.openSource(
                  link.targets[0].evidence,
                  current ? 'current' : undefined,
                );
            },
            navigateDefinition: (evidence) =>
              workspace.openSource(evidence, current ? 'current' : undefined),
            addComment: (body, evidence, forCodex) =>
              workspace.addComment(body, evidence, forCodex, viewer.source?.versionId),
          }}
        >
          <div className={styles.source} onKeyDownCapture={viewer.sourceKeyboard}>
            <SourcePanel
              inline
              flow
              ranges={entry.ranges.length ? entry.ranges : undefined}
              strictRanges={entry.strictRanges}
            />
          </div>
        </WorkspaceContext.Provider>
      )}
    </article>
  );
}
