import type { Evidence, Finding, Scenario } from '../shared/model';
import type { ScenarioChange } from '../shared/scenario-changes';
import type { FlowHandOver } from '../shared/scenario-flows';
import {
  descriptionSections,
  type DescriptionSection,
  type SectionKind,
} from '../shared/scenario-description';
import { reviewDescription } from '../shared/review-description';
import { Markdown } from './Markdown';
import { severity } from './workspace/Badge';
import { plural, t } from '../shared/i18n';
import { cx } from './ui/cx';
import { useState } from 'react';
import { Icon } from './icons';

const labels: Record<Exclude<SectionKind, 'other'>, string> = {
  change: t('What changes'),
  risks: t('Risks and limitations'),
  goal: t('Purpose'),
  flow: t('How it works'),
};
/** Why and how are context: shown quieter than what changes and what may go wrong. */
const quiet = new Set<SectionKind>(['goal', 'flow']);

export interface BriefPart {
  scenario: Scenario;
  service?: string;
  change?: ScenarioChange;
}

/**
 * The description of the selected scenario in the menu: what to look at first, then each part
 * of the flow with what changes and what may go wrong before why and how it works.
 */
export function ScenarioBrief({
  parts,
  handOvers = [],
  findings,
  change,
  showingPrevious,
  onLatest,
  onOpen,
}: {
  /** The scenarios an end-to-end flow joins, in the order they run; one part otherwise. */
  parts: BriefPart[];
  handOvers?: FlowHandOver[];
  findings: Finding[];
  change?: ScenarioChange;
  /** An older review is open; its changes are shown on the latest version. */
  showingPrevious?: boolean;
  onLatest?: () => void;
  onOpen?: (ref: Evidence) => void;
}) {
  const flow = parts.length > 1;
  return (
    <div className="scenario-brief">
      {flow && handOvers.length > 0 && (
        <p className="scenario-brief-chain" aria-label={t('Services of the scenario')}>
          {handOvers.map((handOver, i) => (
            <span key={i}>
              {i === 0 && <strong>{handOver.from}</strong>}
              <span className="scenario-brief-via" title={t('Hands over {0}', handOver.via)}>
                {handOver.via} →
              </span>
              <strong>{handOver.to}</strong>
            </span>
          ))}
        </p>
      )}
      {showingPrevious && change ? (
        <p className="scenario-brief-revision">
          {t('This scenario has changes since the last review.')}{' '}
          <button className="text-button" onClick={onLatest}>
            {t('Show the fixes →')}
          </button>
        </p>
      ) : (
        change && <RevisionNote change={change} parts={parts} />
      )}
      {findings.length > 0 && (
        <section className="scenario-brief-attention" aria-label={t('What to look at')}>
          <ul>
            {findings.map((finding) => (
              <FindingItem key={finding.id} finding={finding} onOpen={onOpen} />
            ))}
          </ul>
        </section>
      )}
      {parts.map((part, i) => (
        <section
          key={part.scenario.id}
          className={cx('scenario-brief-part', flow && 'in-flow')}
          aria-label={part.scenario.title}
        >
          {flow && (
            <header>
              <span className="scenario-brief-step">{i + 1}</span>
              <span className="scenario-brief-title">
                <strong>{part.scenario.title}</strong>
                {part.service && <small>{part.service}</small>}
              </span>
              {!showingPrevious && part.change && (
                <span className="scenario-brief-changed">
                  {part.change.kind === 'added' ? t('new') : t('changed')}
                </span>
              )}
            </header>
          )}
          <Sections
            summary={part.scenario.summary}
            previous={
              !showingPrevious && part.change?.kind !== 'added'
                ? part.change?.previous?.summary
                : undefined
            }
          />
          {!showingPrevious &&
            part.change?.previous &&
            part.change.previous.summary !== part.scenario.summary && (
              <details className="scenario-brief-before">
                <summary>{t('As it was at the last review')}</summary>
                <Sections summary={part.change.previous.summary} />
              </details>
            )}
        </section>
      ))}
    </div>
  );
}

/** A remark: its title opens the explanation and the places in the code it points to. */
export function FindingItem({
  finding,
  onOpen,
}: {
  finding: Finding;
  onOpen?: (ref: Evidence) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className={cx('scenario-brief-finding-item', open && 'open')}>
      <button
        className="scenario-brief-finding"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={cx('scenario-risk', finding.severity)}>{severity[finding.severity]}</span>
        <span className="scenario-brief-finding-title">{finding.title}</span>
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div className="scenario-brief-finding-body">
          <Markdown>{finding.summary}</Markdown>
          {finding.evidence.length > 0 && (
            <div className="scenario-brief-finding-refs">
              {finding.evidence.map((ref, i) => (
                <button
                  key={i}
                  className="text-button"
                  disabled={!onOpen}
                  title={ref.path}
                  onClick={() => onOpen?.(ref)}
                >
                  ↗ {ref.path.split('/').pop()}:{ref.startLine}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** The labelled sections of one description; ones that changed since the review are marked. */
function Sections({ summary, previous }: { summary: string; previous?: string }) {
  const sections = descriptionSections(summary);
  if (!sections) return <Markdown>{reviewDescription(summary, 'scenario')}</Markdown>;
  const before = previous === undefined ? undefined : (descriptionSections(previous) ?? []);
  const changed = (section: DescriptionSection) =>
    !!before &&
    !before.some(
      (old) =>
        old.kind === section.kind && old.title === section.title && old.text === section.text,
    );
  return (
    <dl className="scenario-brief-sections">
      {sections.map((section, i) => (
        <div
          key={i}
          className={cx(
            'scenario-brief-section',
            // Prefixed: plain names such as "change" are taken by other global styles.
            `is-${section.kind}`,
            quiet.has(section.kind) && 'quiet',
            changed(section) && 'revised',
          )}
        >
          <dt>
            {section.kind === 'other' ? section.title : labels[section.kind]}
            {changed(section) && <span className="scenario-brief-revised">{t('changed')}</span>}
          </dt>
          <dd>
            <Markdown>{section.text}</Markdown>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What changed since the last review, in words: which parts and how many calls. */
function RevisionNote({ change, parts }: { change: ScenarioChange; parts: BriefPart[] }) {
  const values = [...change.steps.values()];
  const added = values.filter((value) => value === 'added').length;
  const modified = values.length - added;
  const removed = change.removed.length;
  const calls = [
    added && plural(added, 'call added', 'calls added'),
    modified && plural(modified, 'call changed', 'calls changed'),
    removed && plural(removed, 'call removed', 'calls removed'),
  ].filter(Boolean);
  const changedParts = parts.filter((part) => part.change);
  const what =
    parts.length > 1 && changedParts.length
      ? t(
          'Since the last review: {0}',
          changedParts
            .map((part) =>
              t(
                part.change!.kind === 'added' ? 'part {0} · {1} is new' : 'part {0} · {1} changed',
                parts.indexOf(part) + 1,
                part.service ?? part.scenario.title,
              ),
            )
            .join(', '),
        )
      : change.kind === 'added'
        ? t('New scenario since the last review')
        : t('The scenario changed since the last review');
  return (
    <p className="scenario-brief-revision">
      {what}
      {calls.length > 0 && <span> · {calls.join(', ')}</span>}
    </p>
  );
}
