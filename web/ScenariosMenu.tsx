import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { ScenarioChange } from '../shared/scenario-changes';
import type { Finding, Scenario, Snapshot } from '../shared/model';
import { evidenceService, scenarioServices } from '../shared/source-service';
import { plural, t, tc } from '../shared/i18n';
import { cx } from './ui/cx';
import { Icon } from './icons';

/** The id under which "What changes" is folded, apart from the scenarios. */
const OVERVIEW = '\u0000overview';
const riskLabels: Record<Finding['severity'], string> = {
  high: tc('risk', 'High'),
  medium: tc('risk', 'Medium'),
  low: tc('risk', 'Low'),
  info: tc('risk', 'Info'),
};

export function ScenariosMenu({
  scenarios,
  snapshots,
  selectedId,
  service,
  onService,
  onSelect,
  missingCount,
  roots,
  running,
  canAnalyze,
  onAnalyze,
  overview,
  changes,
  description,
  risk,
  progress,
  onViewed,
}: {
  /** Marks or unmarks every changed method of the scenario at once. */
  onViewed?: (scenario: Scenario, viewed: boolean) => void;
  /** The most severe remark that points into the scenario's code. */
  risk?: (scenario: Scenario) => Finding['severity'] | undefined;
  /** How many of the scenario's changed methods are marked viewed. */
  progress?: (scenario: Scenario) => { viewed: number; total: number } | undefined;
  /** What the selected scenario does, shown in the menu under its entry. */
  description?: ReactNode;
  /** Entry methods without a diagram, listed when diagrams are built on request. */
  roots?: {
    id: string;
    name: string;
    repoId: string;
    evidence?: import('../shared/model').Evidence;
  }[];
  changes?: Map<string, ScenarioChange>;
  scenarios: Scenario[];
  snapshots: Snapshot[];
  selectedId?: string;
  service: string;
  onService: (id: string) => void;
  onSelect: (id: string) => void;
  missingCount: number;
  running: boolean;
  canAnalyze: boolean;
  onAnalyze: () => Promise<void>;
  /** "What changes": its row, and its text shown under it while it is open. */
  overview?: { selected: boolean; onSelect: () => void; content?: ReactNode };
}) {
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  // Low risk: no remark above "low" points into the scenario's code.
  const [hideLow, setHideLow] = useState(false);
  // The chosen item whose details are folded; a click on a chosen item folds or unfolds them.
  const [folded, setFolded] = useState<string | null>(null);
  const choose = (id: string, chosen: boolean, select: () => void) => {
    if (chosen) setFolded((current) => (current === id ? null : id));
    else {
      setFolded(null);
      select();
    }
  };
  const notable = (scenario: Scenario) => {
    const level = risk?.(scenario);
    return level === 'high' || level === 'medium';
  };
  const searched = useMemo(
    () =>
      scenarios
        .filter(
          (scenario) =>
            (service === 'all' || scenario.evidence.some((ref) => ref.repoId === service)) &&
            // Methods are found by the calls of the scenario.
            `${scenarioServices(snapshots, scenario)
              .map((service) => service.name)
              .join(
                ' ',
              )} ${scenario.title} ${scenario.summary} ${scenario.steps.map((step) => step.label).join(' ')}`
              .toLowerCase()
              .includes(search.toLowerCase()),
        )
        .sort((a, b) => Number(changes?.has(b.id) ?? false) - Number(changes?.has(a.id) ?? false)),
    [scenarios, snapshots, service, search, changes],
  );
  const visible = hideLow ? searched.filter(notable) : searched;
  const visibleRoots = (roots ?? []).filter(
    (root) =>
      (service === 'all' || root.repoId === service) &&
      `${root.name} ${evidenceService(snapshots, root.evidence)?.name ?? ''}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const rootService = (root: NonNullable<typeof roots>[number]) =>
    evidenceService(snapshots, root.evidence);
  return (
    <aside
      className="secondary-menu scenarios-menu"
      aria-label={overview ? t('Overview menu') : t('Interaction scenarios menu')}
    >
      <div className="tests-menu-heading">
        <h2>{overview ? t('Overview') : t('Scenarios')}</h2>
        <span>{visible.length}</span>
      </div>
      <div className="tests-filter">
        <label className="menu-search">
          <Icon name="search" size={15} />
          <input
            aria-label={t('Search scenarios')}
            placeholder={t('Find a scenario or method…')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {snapshots.length > 1 && (
          <select
            aria-label={t('Scenario service')}
            value={service}
            onChange={(event) => onService(event.target.value)}
          >
            <option value="all">{t('All services')}</option>
            {snapshots.map((snapshot) => (
              <option key={snapshot.repoId} value={snapshot.repoId}>
                {snapshot.repoName}
              </option>
            ))}
          </select>
        )}
      </div>
      <nav className="scenario-menu-list" aria-label={t('Scenario list')}>
        {overview && (
          <div className={cx('scenario-overview-row', overview.selected && 'active')}>
            <button
              data-menu-item
              aria-current={overview.selected ? 'page' : undefined}
              aria-expanded={
                overview.content ? overview.selected && folded !== OVERVIEW : undefined
              }
              onClick={() => choose(OVERVIEW, overview.selected, overview.onSelect)}
            >
              {t('What changes')}
            </button>
            {risk && searched.length > 0 && (
              <label title={t('Show only scenarios with high or medium risk remarks')}>
                <input
                  type="checkbox"
                  checked={hideLow}
                  onChange={(event) => setHideLow(event.target.checked)}
                />
                {t('Hide low risk')}
              </label>
            )}
          </div>
        )}
        {overview?.selected && overview.content && folded !== OVERVIEW && (
          <div className="scenario-menu-description overview-summary">{overview.content}</div>
        )}
        {visible.map((scenario) => {
          const services = scenarioServices(snapshots, scenario);
          const change = changes?.get(scenario.id);
          const changeLabel =
            change &&
            t(
              '{0} scenario(s) since the last review',
              change.kind === 'added'
                ? t('New')
                : change.kind === 'removed'
                  ? tc('migration', 'Removed')
                  : tc('migration', 'Modified'),
            );
          const level = risk?.(scenario);
          const viewed = progress?.(scenario);
          const selected = selectedId === scenario.id;
          // The open scenario shows its whole description below; the card keeps to the title.
          const open = selected && !!description && folded !== scenario.id;
          return (
            <Fragment key={scenario.id}>
              <div className={cx('scenario-card-wrap', open && 'open')}>
                {/* The title opens the scenario and covers the whole card; the viewed box lies
                    above it, so a click on the box only marks the scenario. */}
                <div className={cx('scenario-card', selected && 'active')}>
                  <span className="scenario-card-head">
                    <button
                      data-menu-item
                      className="scenario-card-title scenario-card-open"
                      aria-current={selected ? 'page' : undefined}
                      aria-expanded={selected ? open : undefined}
                      title={`${scenario.title}\n${services.map((service) => service.name).join(' → ')}`}
                      onClick={() => choose(scenario.id, selected, () => onSelect(scenario.id))}
                    >
                      {scenario.title}
                    </button>
                    {level && level !== 'info' && (
                      <span className={cx('scenario-risk', level)}>{riskLabels[level]}</span>
                    )}
                  </span>
                  {(services.length > 0 || change || (viewed && viewed.total > 0 && onViewed)) && (
                    <span className="scenario-card-meta">
                      <small className="scenario-menu-services">
                        {change && (
                          <span
                            className={`review-revision-dot ${change.kind}`}
                            title={changeLabel}
                            aria-label={changeLabel}
                          />
                        )}
                        {services.map((service) => service.name).join(' → ')}
                      </small>
                      {viewed && viewed.total > 0 && onViewed && (
                        <label
                          className="scenario-card-viewed"
                          title={t('Mark every changed method of the scenario as viewed')}
                        >
                          <input
                            type="checkbox"
                            checked={viewed.viewed === viewed.total}
                            ref={(input) => {
                              if (input)
                                input.indeterminate =
                                  viewed.viewed > 0 && viewed.viewed < viewed.total;
                            }}
                            onChange={(event) => onViewed(scenario, event.target.checked)}
                          />
                          {t('viewed')}
                        </label>
                      )}
                    </span>
                  )}
                  {viewed && viewed.total > 0 && (
                    <span
                      className={cx(
                        'scenario-card-progress',
                        viewed.viewed === viewed.total && 'done',
                      )}
                    >
                      <span>
                        {viewed.viewed === viewed.total
                          ? `✓ ${t('Viewed')}`
                          : `${viewed.viewed} / ${plural(viewed.total, 'method', 'methods')}`}
                      </span>
                      <span>{Math.round((viewed.viewed / viewed.total) * 100)}%</span>
                      <span className="scenario-card-bar" aria-hidden="true">
                        <i style={{ width: `${(viewed.viewed / viewed.total) * 100}%` }} />
                      </span>
                    </span>
                  )}
                </div>
                {/* The open scenario and its description make one panel. */}
                {open && <div className="scenario-menu-description">{description}</div>}
              </div>
            </Fragment>
          );
        })}
        {visibleRoots.length > 0 && (
          <>
            <h3 className="scenario-menu-group">{t('Without a diagram')}</h3>
            {visibleRoots.map((root) => (
              <button
                key={root.id}
                data-menu-item
                className={`menu-change-item pending ${selectedId === root.id ? 'active' : ''}`}
                aria-current={selectedId === root.id ? 'page' : undefined}
                title={`${rootService(root)?.name ?? ''} · ${root.name}`}
                onClick={() => onSelect(root.id)}
              >
                <span>{root.name}</span>
                {rootService(root) && (
                  <small className="scenario-menu-services">{rootService(root)!.name}</small>
                )}
              </button>
            ))}
          </>
        )}
        {!visible.length && !visibleRoots.length && (
          <p className="tests-menu-empty">
            {search || hideLow
              ? t('No scenarios found')
              : t('No scenarios for the selected services yet')}
          </p>
        )}
      </nav>
      {canAnalyze && !roots && missingCount > 0 && (
        <div className="scenario-coverage-action">
          <small>
            {t('Entry methods not analyzed:')} {missingCount}
          </small>
          <button
            disabled={running}
            onClick={() => {
              setError('');
              void onAnalyze().catch((error) => setError(error.message));
            }}
          >
            {running ? t('Completing scenarios…') : t('Complete scenarios')}
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </aside>
  );
}
