import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { Evidence, Finding, InterfaceChange, Snapshot } from '../../shared/model';
import { changedFileCodeEntry } from '../../shared/scenario-code';
import { uiItems } from '../../shared/ui-items';
import { errorMessage } from '../../shared/errors';
import { t, tc } from '../../shared/i18n';
import { api } from '../api';
import { fetchSession } from '../sessions';
import { cx } from '../ui/cx';
import { Icon } from '../icons';
import { Empty } from '../components';
import { Markdown } from '../Markdown';
import { FindingItem } from '../ScenarioBrief';
import { useWorkspace } from '../workspace/state';
import { CodeFlow } from './ScenarioCode';

/** The row of the whole interface, apart from the changes. */
const ALL = '\u0000all';
const riskLabels = { high: tc('risk', 'High'), check: t('Worth checking') };
type FileRef = { repoId: string; path: string };

/** One row of the menu: a change as the user meets it, or a component when none is described. */
interface Entry {
  id: string;
  title: string;
  meta: string;
  risk: InterfaceChange['risk'];
  files: FileRef[];
  text?: string;
  details?: string;
  findings: Finding[];
}

const sameFile = (a: FileRef, b: FileRef) => a.repoId === b.repoId && a.path === b.path;
const uniqueFiles = (refs: FileRef[]) =>
  refs.filter((ref, i) => refs.findIndex((other) => sameFile(other, ref)) === i);
const fileName = (path: string) => path.split('/').pop()!;

/** The changed files as code blocks, one per file; a removed file shows its old version. */
function codeEntries(files: FileRef[], snapshots: Snapshot[]) {
  return snapshots.flatMap((snapshot) =>
    snapshot.files
      .filter((file) =>
        files.some(
          (ref) =>
            ref.repoId === snapshot.repoId && (ref.path === file.path || ref.path === file.oldPath),
        ),
      )
      .map((file) => changedFileCodeEntry(snapshot.repoId, file))
      .filter((entry) => entry.ranges.length > 0),
  );
}

/** The remarks that point into the given files, most severe first. */
function remarks(findings: Finding[], files: FileRef[]) {
  const rank = { high: 0, medium: 1, low: 2, info: 3 };
  return findings
    .filter((finding) => finding.evidence.some((ref) => files.some((file) => sameFile(file, ref))))
    .sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/**
 * The review of the user interface, laid out like the overview: a description of what the user
 * will see, then the changes one by one in the menu, and their code on the right.
 */
export function InterfacePage() {
  const { session, sessionData, setSession, liveSession, result, fileViews, reviewVersion } =
    useWorkspace();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const selectedId = params.get('ui') ?? '';
  const storageKey = session && `interfaceItem:${session.id}`;
  const select = (id: string) => {
    const next = new URLSearchParams(window.location.search);
    if (id) next.set('ui', id);
    else next.delete('ui');
    navigate({ search: next.size ? `?${next}` : '' }, { replace: true });
    try {
      if (storageKey) localStorage.setItem(storageKey, id);
    } catch {}
  };
  // The section reopens on the change read last in this review.
  useEffect(() => {
    if (selectedId || !storageKey) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(storageKey);
    } catch {}
    if (saved) select(saved);
  }, [storageKey]);
  const overview = result?.interface;
  const findings = result?.findings ?? [];
  const components = useMemo(
    () => uiItems(session?.snapshots ?? [], result?.changes, findings),
    [session?.snapshots, result?.changes, result?.findings],
  );
  const entries = useMemo<Entry[]>(
    () =>
      overview
        ? overview.changes.map((change) => {
            const files = uniqueFiles(
              change.evidence.map(({ repoId, path }) => ({ repoId, path })),
            );
            return {
              id: change.id,
              title: change.title,
              meta: [...new Set(files.map((file) => fileName(file.path)))].join(', '),
              risk: change.risk,
              files,
              text: change.text,
              details: change.details,
              findings: remarks(findings, files),
            };
          })
        : // Not described yet: the changed components, with what their cards say.
          components.map((item) => ({
            id: item.id,
            title: item.title,
            meta: item.folder,
            risk: item.risk,
            files: item.paths.map((path) => ({ repoId: item.repoId, path })),
            text: item.cards.map((card) => card.text).join(' '),
            findings: item.findings,
          })),
    [overview, components, result?.findings],
  );
  const [describing, setDescribing] = useState(false);
  const [error, setError] = useState('');
  if (!session) return null;
  if (!components.length && !overview?.changes.length)
    return (
      <Empty title={t('No user interface changes')}>
        {t('This review changes no components, templates or styles.')}
      </Empty>
    );
  const describe = async () => {
    setDescribing(true);
    setError('');
    try {
      await api(`/sessions/${sessionData!.id}/interface-analysis`, 'POST', {});
      const updated = await fetchSession(sessionData!.id);
      if (liveSession.current === updated.id) setSession(updated);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDescribing(false);
    }
  };
  const selected = entries.find((entry) => entry.id === selectedId);
  const snapshotOf = (repoId: string) =>
    session.snapshots.find((snapshot) => snapshot.repoId === repoId);
  // A change is viewed when each of its files is, the mark "Code and review" shows.
  const progress = (entry: Entry) => {
    if (fileViews.loading) return undefined;
    const marked = entry.files.filter((file) => {
      const snapshot = snapshotOf(file.repoId);
      return snapshot && fileViews.isViewed(snapshot, file.path);
    });
    return { viewed: marked.length, total: entry.files.length };
  };
  const setViewed = (entry: Entry, viewed: boolean) => {
    for (const file of entry.files) {
      const snapshot = snapshotOf(file.repoId);
      if (snapshot && fileViews.isViewed(snapshot, file.path) !== viewed)
        void fileViews.setViewed(snapshot, file.path, viewed);
    }
  };
  const allFiles = uniqueFiles(
    components.flatMap((item) => item.paths.map((path) => ({ repoId: item.repoId, path }))),
  );
  const shownFiles = selected ? selected.files : allFiles;
  return (
    <>
      <InterfaceMenu
        entries={entries}
        selected={selected}
        onSelect={select}
        progress={progress}
        onViewed={reviewVersion ? undefined : setViewed}
        summary={
          overview?.summary ? (
            <Markdown>{overview.summary}</Markdown>
          ) : (
            <div className="ui-describe">
              <p className="scenario-menu-note">
                {t(
                  'Codex has not described the interface yet: below are the changed components. A description gathers them into the changes the user will see.',
                )}
              </p>
              {!reviewVersion && (
                <button className="primary" disabled={describing} onClick={() => void describe()}>
                  {describing ? t('Describing the interface…') : t('Describe the interface')}
                </button>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          )
        }
      />
      <section
        className="overview-workspace"
        aria-label={selected ? selected.title : t('Code of the interface')}
      >
        <CodeFlow
          entries={(snapshots) => codeEntries(shownFiles, snapshots)}
          dependency={selected?.id ?? ALL}
          requiresIndex={false}
          loading={t('Loading the code of the changes…')}
          empty={t('This version has no code changes.')}
        />
      </section>
    </>
  );
}

function InterfaceMenu({
  entries,
  selected,
  onSelect,
  progress,
  onViewed,
  summary,
}: {
  entries: Entry[];
  selected?: Entry;
  onSelect: (id: string) => void;
  progress: (entry: Entry) => { viewed: number; total: number } | undefined;
  onViewed?: (entry: Entry, viewed: boolean) => void;
  summary: ReactNode;
}) {
  const { openSource, reviewVersion } = useWorkspace();
  const [search, setSearch] = useState('');
  // The chosen row whose details are folded; a click on a chosen row folds or unfolds them.
  const [folded, setFolded] = useState<string | null>(null);
  const choose = (id: string, chosen: boolean) => {
    if (chosen) setFolded((current) => (current === id ? null : id));
    else {
      setFolded(null);
      onSelect(id === ALL ? '' : id);
    }
  };
  const query = search.toLowerCase();
  const visible = entries.filter((entry) =>
    `${entry.title} ${entry.meta} ${entry.text ?? ''} ${entry.details ?? ''}`
      .toLowerCase()
      .includes(query),
  );
  const all = !selected;
  return (
    <aside className="secondary-menu scenarios-menu" aria-label={t('Interface menu')}>
      <div className="tests-menu-heading">
        <h2>{t('Interface')}</h2>
        <span>{visible.length}</span>
      </div>
      <div className="tests-filter">
        <label className="menu-search">
          <Icon name="search" size={15} />
          <input
            aria-label={t('Search interface changes')}
            placeholder={t('Find a change or a text…')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      <nav className="scenario-menu-list" aria-label={t('Interface changes')}>
        <div className={cx('scenario-overview-row', all && 'active')}>
          <button
            data-menu-item
            aria-current={all ? 'page' : undefined}
            aria-expanded={all && folded !== ALL}
            onClick={() => choose(ALL, all)}
          >
            {t('What the user will see')}
          </button>
        </div>
        {all && folded !== ALL && (
          <div className="scenario-menu-description overview-summary">{summary}</div>
        )}
        {visible.map((entry) => {
          const chosen = selected?.id === entry.id;
          const open = chosen && folded !== entry.id;
          const viewed = progress(entry);
          return (
            <div key={entry.id} className={cx('scenario-card-wrap', open && 'open')}>
              <div className={cx('scenario-card', chosen && 'active')}>
                <span className="scenario-card-head">
                  <button
                    data-menu-item
                    className="scenario-card-title scenario-card-open"
                    aria-current={chosen ? 'page' : undefined}
                    aria-expanded={chosen ? open : undefined}
                    title={entry.files.map((file) => file.path).join('\n')}
                    onClick={() => choose(entry.id, chosen)}
                  >
                    {entry.title}
                  </button>
                  {entry.risk !== 'none' && (
                    <span
                      className={cx('scenario-risk', entry.risk === 'high' ? 'high' : 'medium')}
                    >
                      {riskLabels[entry.risk]}
                    </span>
                  )}
                </span>
                <span className="scenario-card-meta">
                  <small className="scenario-menu-services">{entry.meta}</small>
                  {viewed && viewed.total > 0 && onViewed && (
                    <label
                      className="scenario-card-viewed"
                      title={t('Mark every changed file of this change as viewed')}
                    >
                      <input
                        type="checkbox"
                        checked={viewed.viewed === viewed.total}
                        ref={(input) => {
                          if (input)
                            input.indeterminate = viewed.viewed > 0 && viewed.viewed < viewed.total;
                        }}
                        onChange={(event) => onViewed(entry, event.target.checked)}
                      />
                      {t('viewed')}
                    </label>
                  )}
                </span>
              </div>
              {open && (
                <div className="scenario-menu-description">
                  <ChangeBrief
                    entry={entry}
                    onOpen={(ref) => void openSource(ref, reviewVersion?.id ?? 'current')}
                  />
                </div>
              )}
            </div>
          );
        })}
        {!visible.length && <p className="tests-menu-empty">{t('No changes found')}</p>}
      </nav>
    </aside>
  );
}

/** What the user sees now, the remarks about it and, folded, what is worth knowing beyond it. */
function ChangeBrief({ entry, onOpen }: { entry: Entry; onOpen: (ref: Evidence) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="scenario-brief">
      {entry.text && <p className="ui-brief-text">{entry.text}</p>}
      {(entry.findings.length > 0 || entry.details) && (
        <section className="scenario-brief-attention" aria-label={t('What to look at')}>
          <ul>
            {entry.findings.map((finding) => (
              <FindingItem key={finding.id} finding={finding} onOpen={onOpen} />
            ))}
            {entry.details && (
              <li className={cx('scenario-brief-finding-item', open && 'open')}>
                <button
                  className="scenario-brief-finding"
                  aria-expanded={open}
                  onClick={() => setOpen((value) => !value)}
                >
                  <span className="scenario-brief-finding-title">{t('Details')}</span>
                  <Icon name="chevronDown" size={13} />
                </button>
                {open && (
                  <div className="scenario-brief-finding-body">
                    <Markdown>{entry.details}</Markdown>
                  </div>
                )}
              </li>
            )}
          </ul>
        </section>
      )}
    </div>
  );
}
