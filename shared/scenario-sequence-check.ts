import { t } from './i18n.js';
import type { IndexedMethod, Scenario, SourceIndex } from './model.js';
import {
  indexedEventSender,
  indexedMethodLabel,
  inspectIndexedCallChain,
  sameInvocation,
  type IndexedCallEdge,
} from './sequence-calls.js';
import { databaseMethod } from './sequence-method.js';
import { overlaps } from './sequence.js';

type Step = Scenario['steps'][number];

const endpoints = (label: string) =>
  /^([\w$]+(?:\.[\w$]+)?)(?:\([^)]*\))?\s*(?:→|->)\s*([\w$]+\.[\w$]+)/.exec(label);

function invocationIn(method: IndexedMethod, step: Step, name: string) {
  const sites = (method.callSites ?? []).filter(
    (site) => site.name === name && step.evidence.some((ref) => overlaps(ref, site.evidence)),
  );
  return sites.length === 1 ? sites[0].evidence : undefined;
}

function showsCall(step: Step, edge: IndexedCallEdge) {
  const pair = endpoints(step.label);
  const caller = indexedMethodLabel(edge.caller);
  if (
    step.kind !== 'call' ||
    !pair ||
    (pair[1] !== caller && pair[1] !== caller.split('.')[0]) ||
    pair[2] !== indexedMethodLabel(edge.callee)
  )
    return false;
  const site = invocationIn(edge.caller, step, edge.call.name);
  return !!site && sameInvocation(site, edge.call.evidence);
}

/** Checks the saved scenario against invocation sites from the same source snapshot. */
export function checkScenarioSequences(scenarios: Scenario[], indexes: SourceIndex[]) {
  const methods = indexes.flatMap((index) => index.methods);
  const gaps = new Set<string>();
  const checked = scenarios.map((scenario) => {
    const report = (detail: string) =>
      gaps.add(t('Scenario “{0}” sequence check: {1}', scenario.title, detail));
    const steps: Step[] = [];
    const ids = new Set(scenario.steps.map((step) => step.id));
    scenario.steps.forEach((step, index) => {
      const previous = scenario.steps[index - 1];
      const pair = step.kind === 'call' ? endpoints(step.label) : null;
      const earlier = previous?.kind === 'call' ? endpoints(previous.label) : null;
      if (pair && earlier && earlier[1] === pair[1] && previous.branch === step.branch) {
        const callers = methods.filter(
          (method) =>
            indexedMethodLabel(method) === pair[1] &&
            previous.evidence.some((ref) => overlaps(ref, method.evidence)) &&
            step.evidence.some((ref) => overlaps(ref, method.evidence)),
        );
        if (callers.length === 1) {
          const first = invocationIn(callers[0], previous, earlier[2].split('.')[1]);
          const second = invocationIn(callers[0], step, pair[2].split('.')[1]);
          if (first && second && second.endLine < first.startLine)
            report(t('Check the order of {0} and {1} against the source.', earlier[2], pair[2]));
        }
      }
      const target =
        step.kind === 'event'
          ? indexedEventSender(step, indexes)
          : step.kind === 'database'
            ? databaseMethod(step, indexes)
            : undefined;
      if (target) {
        const { edges, ambiguous } = inspectIndexedCallChain(step.evidence, target, indexes);
        const label = indexedMethodLabel(target);
        if (ambiguous) report(t('The calls leading to {0} could not be resolved uniquely.', label));
        for (const edge of edges) {
          if (edge.caller.evidence.path === edge.callee.evidence.path) continue;
          if (steps.some((shown) => showsCall(shown, edge))) continue;
          if (scenario.steps.slice(index + 1).some((shown) => showsCall(shown, edge))) {
            report(
              t('The call to {0} appears after {1}.', indexedMethodLabel(edge.callee), step.label),
            );
            break;
          }
          const ref = edge.call.evidence;
          const id = `verified:${step.id}:${ref.side}:${ref.path}:${ref.startLine}:${edge.callee.name}`;
          if (ids.has(id)) continue;
          ids.add(id);
          steps.push({
            id,
            from: ref.repoId,
            to: edge.callee.evidence.repoId,
            kind: 'call',
            label: `${indexedMethodLabel(edge.caller)} -> ${indexedMethodLabel(edge.callee)}`,
            confidence: 'inferred',
            change: 'unknown',
            branch: step.branch,
            evidence: [ref, edge.callee.evidence],
          });
        }
        const producer = previous && endpoints(previous.label);
        if (
          !ambiguous &&
          !edges.length &&
          step.kind === 'event' &&
          previous?.kind === 'call' &&
          previous.from === step.from &&
          previous.branch === step.branch &&
          producer &&
          producer[1] !== label &&
          producer[1] !== label.split('.')[0] &&
          producer[2] !== label
        )
          report(t('No call to {0} was confirmed before the event.', label));
      }
      steps.push(step);
    });
    return { ...scenario, steps };
  });
  return { scenarios: checked, gaps: [...gaps] };
}
