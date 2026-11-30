import type { ScenarioChange } from '../shared/scenario-changes';
import type React from 'react';
import type { Evidence, Finding, Scenario, Snapshot } from '../shared/model';
import type { LinkedScenarios } from '../shared/scenario-flows';
import { scenarioFindings } from '../shared/scenario-description';
import { scenarioService } from '../shared/source-service';
import { ScenarioBrief } from './ScenarioBrief';
import { omitSections, reviewDescription } from '../shared/review-description';
import { Markdown } from './Markdown';
import { ScenariosMenu } from './ScenariosMenu';
import { ViewSwitch, type ItemView, type ViewOptions } from './ui/ViewSwitch';
import { t } from '../shared/i18n';
import { useState } from 'react';

export interface DiagramRequests {
  roots: {
    id: string;
    name: string;
    repoId: string;
    evidence?: import('../shared/model').Evidence;
  }[];
  onBuild: (id: string) => Promise<void>;
}

/** The page of an entry method whose diagram has not been built: one button builds it. */
function DiagramRequest({
  name,
  running,
  onBuild,
}: {
  name: string;
  running: boolean;
  onBuild: () => Promise<void>;
}) {
  const [error, setError] = useState(''),
    [sent, setSent] = useState(false);
  return (
    <section className="overview-workspace" aria-label={name}>
      <header className="overview-workspace-toolbar">
        <h2>{name}</h2>
      </header>
      <div className="overview-workspace-content">
        <p>
          {t(
            'The diagram of this entry method has not been built yet. Codex reads only this method and its calls.',
          )}
        </p>
        <button
          className="primary"
          disabled={running}
          onClick={() => {
            setError('');
            setSent(true);
            void onBuild().catch((cause) => {
              setSent(false);
              setError(cause.message);
            });
          }}
        >
          {running && sent ? t('Building the diagram…') : t('Build the diagram')}
        </button>
        {running && !sent && <p role="status">{t('Wait until the current analysis finishes.')}</p>}
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

const scenarioViews: ViewOptions = [
  ['code', t('Code')],
  ['diagram', t('Diagram')],
];

export function OverviewView({
  summary,
  scenarios,
  snapshots,
  service,
  onService,
  selectedId,
  onSelect,
  view,
  onView,
  diagram,
  code,
  hasDiagram,
  missingCount,
  onRequest,
  running,
  canAnalyze,
  onAnalyze,
  children,
  changes,
  showingPrevious,
  onLatest,
  title = t('What changes'),
  intro,
  findings = [],
  linked,
  progress,
  onViewed,
  onOpen,
  changesCode,
}: {
  /** The code of all changes, shown while "What changes" is open and its text is in the menu. */
  changesCode?: React.ReactNode;
  /** Remarks of the review; each scenario lists those that point into its code. */
  findings?: Finding[];
  /** How end-to-end scenarios are made of the scenarios of single services. */
  linked?: Pick<LinkedScenarios, 'parts' | 'serviceNames' | 'handOvers'>;
  progress?: (scenario: Scenario) => { viewed: number; total: number } | undefined;
  onViewed?: (scenario: Scenario, viewed: boolean) => void;
  onOpen?: (ref: Evidence) => void;
  /** Heading of the summary page, shown while no scenario is selected. */
  title?: string;
  /** Replaces the PR description at the top of the summary page. */
  intro?: React.ReactNode;
  /** The selected scenario lives in the address; empty for the summary page. */
  selectedId: string;
  onSelect: (id: string) => void;
  /** A scenario is shown as its description or as its interaction diagram. */
  view: ItemView;
  onView: (view: ItemView) => void;
  code: (scenario: Scenario, views: React.ReactNode) => React.ReactNode;
  diagram: (scenario: Scenario, views: React.ReactNode) => React.ReactNode;
  /** A scenario without a single drawable step is only described. */
  hasDiagram: (scenario: Scenario) => boolean;
  changes?: Map<string, ScenarioChange>;
  showingPrevious?: boolean;
  onLatest?: (id: string) => void;
  summary: string;
  scenarios: Scenario[];
  snapshots: Snapshot[];
  service: string;
  onService: (id: string) => void;
  missingCount: number;
  /** Diagrams run on request: entry methods without one, each built from its own page. */
  onRequest?: DiagramRequests;
  running: boolean;
  canAnalyze: boolean;
  onAnalyze: () => Promise<void>;
  children: React.ReactNode;
}) {
  const selected = scenarios.find(
    (s) =>
      s.id === selectedId &&
      (service === 'all' || s.evidence.some((ref) => ref.repoId === service)),
  );
  const drawable = !!selected && hasDiagram(selected);
  // The description of a scenario sits in the menu, so the page opens on its code.
  const scenarioView = view === 'diagram' && drawable ? 'diagram' : 'code';
  const views = (
    <ViewSwitch
      view={scenarioView}
      onView={onView}
      label={t('Scenario view')}
      diagram={drawable}
      options={scenarioViews}
      icons={{ code: 'code', diagram: 'sequence' }}
    />
  );
  const requested = !selected
    ? onRequest?.roots.find(
        (root) => root.id === selectedId && (service === 'all' || root.repoId === service),
      )
    : undefined;
  // "What changes" lives in the menu whenever its code can take the page, even without scenarios.
  const menu = scenarios.length > 0 || !!onRequest?.roots.length || !!changesCode;
  const summaryContent = (
    <>
      {intro ?? (
        <Markdown>
          {omitSections(
            reviewDescription(
              summary ||
                t(
                  'The model has not prepared a change description yet. Extracted data is available in the sections.',
                ),
            ),
            [t('Before and after')],
          )}
        </Markdown>
      )}
      {children}
    </>
  );
  return (
    <>
      {menu && (
        <ScenariosMenu
          scenarios={scenarios}
          changes={changes}
          snapshots={snapshots}
          service={service}
          onService={(id) => {
            onService(id);
            onSelect('');
          }}
          selectedId={selected?.id ?? requested?.id}
          onSelect={onSelect}
          roots={onRequest?.roots}
          overview={{
            selected: !selected && !requested,
            onSelect: () => onSelect(''),
            // With a menu, what changes is read there, like a scenario, and its code is on the right.
            content: changesCode ? summaryContent : undefined,
          }}
          risk={(scenario) => scenarioFindings(scenario, findings)[0]?.severity}
          progress={progress}
          onViewed={onViewed}
          description={
            selected && (
              <ScenarioBrief
                key={selected.id}
                parts={(linked?.parts.get(selected.id) ?? [selected]).map((part) => ({
                  scenario: part,
                  service:
                    linked?.serviceNames.get(part.id) ?? scenarioService(snapshots, part)?.name,
                  // A single scenario's changes are the ones of the whole entry.
                  change: changes?.get(part.id),
                }))}
                handOvers={linked?.handOvers.get(selected.id)}
                findings={scenarioFindings(selected, findings)}
                change={changes?.get(selected.id)}
                showingPrevious={showingPrevious}
                onLatest={() => onLatest?.(selected.id)}
                onOpen={onOpen}
              />
            )
          }
          missingCount={missingCount}
          running={running}
          canAnalyze={canAnalyze}
          onAnalyze={onAnalyze}
        />
      )}
      {requested && onRequest ? (
        <DiagramRequest
          key={requested.id}
          name={requested.name}
          running={running}
          onBuild={() => onRequest.onBuild(requested.id)}
        />
      ) : selected ? (
        scenarioView === 'diagram' ? (
          diagram(selected, views)
        ) : (
          code(selected, views)
        )
      ) : menu && changesCode ? (
        changesCode
      ) : (
        <section className="overview-workspace" aria-label={title}>
          <header className="overview-workspace-toolbar">
            <h2>{title}</h2>
          </header>
          <div className="overview-workspace-content" key="summary">
            {summaryContent}
          </div>
        </section>
      )}
    </>
  );
}
