import type { Evidence, IndexedMethod, Scenario, Snapshot, SourceIndex } from './model.js';
import type { RevisionChange, ScenarioChange } from './scenario-changes.js';
import { evidenceService } from './source-service.js';
import { reviewDescription } from './review-description.js';
import { t } from './i18n.js';

/**
 * Scenarios are built per entry method, so one business flow through several services arrives
 * as several scenarios. Here they are joined back into one end-to-end scenario where the code
 * shows the hand-over: an event whose message type the other entry method receives, or a call
 * that lands on the other entry method.
 */
export const FLOW_PREFIX = 'flow:';

type Step = Scenario['steps'][number];
interface Link {
  from: Scenario;
  to: Scenario;
  /** The step of `from` after which `to` runs. */
  step: Step;
  /** The message types an event hands over; empty for a direct call. */
  types: string[];
  entry?: IndexedMethod;
  /** The step ends elsewhere (at the sending framework): the hand-over is drawn as a step. */
  drawn: boolean;
}
export interface LinkedScenarios {
  /** Scenarios in their order, each flow in place of its first part. */
  scenarios: Scenario[];
  /** Part scenario id → id of the flow that contains it. */
  flowOf: Map<string, string>;
  /** Flow id → its part scenarios in the order they run. */
  parts: Map<string, Scenario[]>;
  /** Part scenario id → the service its entry method belongs to. */
  serviceNames: Map<string, string>;
  /** Flow id → how its parts hand over to each other, in the order they run. */
  handOvers: Map<string, FlowHandOver[]>;
}
export interface FlowHandOver {
  from: string;
  to: string;
  /** The message types of an event, or the method a call lands on. */
  via: string;
}

// Containers, framework arguments and plain values say nothing about which message it is.
const generic = new Set(
  'List Set Collection Iterable Map MutableList MutableSet Array Sequence Optional Mono Flux Flow Message ConsumerRecord ConsumerRecords ProducerRecord Acknowledgment Headers MessageHeaders Channel String Int Long Short Byte Double Float Boolean Integer Number Object Any Unit Void BigDecimal UUID Instant LocalDate LocalDateTime OffsetDateTime Duration Exception Throwable Continuation'.split(
    ' ',
  ),
);

/** Simple names of the parameter types of a method, without containers and plain values. */
export function parameterTypes(method: Pick<IndexedMethod, 'name' | 'signature'>): string[] {
  const start = new RegExp(`\\b${method.name.replace(/\W/g, '\\$&')}\\s*(?:<[^()]*>\\s*)?\\(`).exec(
    method.signature,
  );
  if (!start) return [];
  let depth = 0,
    end = start.index + start[0].length;
  for (; end < method.signature.length; end++) {
    const char = method.signature[end];
    if (char === '(') depth++;
    else if (char === ')' && depth-- === 0) break;
  }
  const params = method.signature
    .slice(start.index + start[0].length, end)
    // Annotations of parameters name no type: @Payload, @Header("x").
    .replace(/@[\w.]+(?:\([^)]*\))?/g, '');
  return [...new Set(params.match(/\b[A-Z][A-Za-z0-9_]*\b/g) ?? [])].filter(
    (name) => !generic.has(name),
  );
}

const endpoint = (label: string, side: 0 | 1) => {
  const part = label.split('->')[side]?.trim() ?? '';
  const match = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/.exec(part);
  return match ? { owner: match[1], name: match[2] } : undefined;
};
const fileOwner = (method: IndexedMethod) =>
  method.evidence.path
    .split('/')
    .pop()!
    .replace(/\.\w+$/, '');
/** How the analysis names an entry method, as in scenario-coverage. */
const entryKey = (method: IndexedMethod) =>
  `${method.evidence.repoId}:${method.evidence.side}:${method.evidence.path}:${method.name}:${method.signature.replace(/\s+/g, ' ').trim()}`;
const firstCall = (scenario: Scenario) => scenario.steps.find((step) => step.kind !== 'return');

/** Joins scenarios of one end-to-end flow; scenarios that hand nothing over stay as they are. */
export function linkScenarios(
  scenarios: Scenario[],
  indexes: SourceIndex[],
  snapshots: Snapshot[],
): LinkedScenarios {
  const none: LinkedScenarios = {
    scenarios,
    flowOf: new Map(),
    parts: new Map(),
    serviceNames: new Map(),
    handOvers: new Map(),
  };
  if (scenarios.length < 2 || !indexes.length) return none;
  const byLabel = new Map<string, IndexedMethod[]>();
  for (const method of indexes.flatMap((index) => index.methods)) {
    if (method.evidence.side !== 'head') continue;
    for (const owner of new Set([method.owner?.split('.').pop(), fileOwner(method)]))
      if (owner)
        byLabel.set(`${owner}.${method.name}`, [
          ...(byLabel.get(`${owner}.${method.name}`) ?? []),
          method,
        ]);
  }
  const resolve = (scenario: Scenario, at?: { owner: string; name: string }) => {
    if (!at) return undefined;
    const found = byLabel.get(`${at.owner}.${at.name}`) ?? [];
    const paths = new Set(
      [...scenario.evidence, ...scenario.steps.flatMap((step) => step.evidence)].map(
        (ref) => `${ref.repoId}:${ref.path}`,
      ),
    );
    const own = found.filter((m) => paths.has(`${m.evidence.repoId}:${m.evidence.path}`));
    return (own.length ? own : found).length === 1 ? (own[0] ?? found[0]) : undefined;
  };
  const serviceOf = (ref?: Evidence) => evidenceService(snapshots, ref)?.id ?? ref?.repoId;
  const entries = new Map(
    scenarios.map((scenario) => {
      const step = firstCall(scenario);
      return [scenario.id, step && resolve(scenario, endpoint(step.label, 0))] as const;
    }),
  );
  const links: Link[] = [];
  const linked = (from: Scenario, to: Scenario) =>
    links.some((link) => link.from === from && link.to === to);
  const sentTypes = (from: Scenario, step: Step) => {
    const sender = step.kind === 'event' ? resolve(from, endpoint(step.label, 0)) : undefined;
    return sender ? parameterTypes(sender) : [];
  };
  const lands = (step: Step, entry: IndexedMethod) => {
    const target = endpoint(step.label, 1);
    return !!target && `${target.owner}.${target.name}` === `${fileOwner(entry)}.${entry.name}`;
  };
  // The model names the entry a step hands over to: the scenario of that entry, by its id or
  // by the entry method it starts with.
  const byEntry = new Map<string, Scenario>();
  for (const scenario of scenarios) {
    byEntry.set(scenario.id, scenario);
    const entry = entries.get(scenario.id);
    if (entry) byEntry.set(entryKey(entry), scenario);
  }
  for (const from of scenarios)
    for (const step of from.steps) {
      const to = step.next ? byEntry.get(step.next) : undefined;
      if (!to || to === from || linked(from, to)) continue;
      const entry = entries.get(to.id);
      links.push({
        from,
        to,
        step,
        types: entry
          ? parameterTypes(entry).filter((type) => sentTypes(from, step).includes(type))
          : [],
        entry,
        drawn: !!entry && step.kind === 'event' && !lands(step, entry),
      });
    }
  // Older answers have no hand-overs: an event whose message type another entry receives, or a
  // call that lands on another entry, joins them.
  for (const from of scenarios)
    for (const step of from.steps) {
      if (step.kind !== 'event' && step.kind !== 'call') continue;
      const sent = sentTypes(from, step);
      for (const to of scenarios) {
        const entry = entries.get(to.id);
        if (to === from || !entry || linked(from, to)) continue;
        // Within one service the entry is simply another scenario of the same code.
        if (serviceOf(entry.evidence) === serviceOf(step.evidence[0] ?? from.evidence[0])) continue;
        if (step.kind === 'call') {
          if (lands(step, entry)) links.push({ from, to, step, types: [], entry, drawn: false });
          continue;
        }
        const types = parameterTypes(entry).filter((type) => sent.includes(type));
        if (types.length) links.push({ from, to, step, types, entry, drawn: !lands(step, entry) });
      }
    }
  if (!links.length) return none;

  // Connected scenarios form one flow; it starts with the scenarios nothing hands over to.
  const group = new Map(scenarios.map((s) => [s.id, s.id]));
  const root = (id: string): string => (group.get(id) === id ? id : root(group.get(id)!));
  for (const link of links) group.set(root(link.to.id), root(link.from.id));
  const flowOf = new Map<string, string>();
  const parts = new Map<string, Scenario[]>();
  const serviceNames = new Map<string, string>();
  const handOvers = new Map<string, FlowHandOver[]>();
  const merged = new Map<string, Scenario>();
  const groups = new Map<string, Scenario[]>();
  for (const scenario of scenarios)
    groups.set(root(scenario.id), [...(groups.get(root(scenario.id)) ?? []), scenario]);
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const inner = links.filter((link) => members.includes(link.from));
    const starts = members.filter((s) => !inner.some((link) => link.to === s));
    const order: Scenario[] = [];
    const steps: Step[] = [];
    const used: Link[] = [];
    const visit = (scenario: Scenario) => {
      if (order.includes(scenario)) return;
      order.push(scenario);
      for (const step of scenario.steps) {
        steps.push(step);
        for (const link of inner.filter((l) => l.step === step && !order.includes(l.to))) {
          if (link.drawn) steps.push(handOver(link, snapshots));
          used.push(link);
          visit(link.to);
        }
      }
    };
    for (const scenario of [...starts, ...members]) visit(scenario);
    const id = `${FLOW_PREFIX}${order[0].id}`;
    for (const scenario of order) {
      const name = evidenceService(snapshots, entries.get(scenario.id)?.evidence)?.name;
      if (name) serviceNames.set(scenario.id, name);
    }
    // The flow takes the place of whichever part came first in the list.
    merged.set(members[0].id, {
      id,
      title: order.map((s) => s.title).join(' → '),
      summary: flowSummary(order.map((s) => [s, serviceNames.get(s.id)])),
      confidence: 'inferred',
      services: [...new Set(order.flatMap((s) => s.services))],
      evidence: order.flatMap((s) => s.evidence),
      steps,
    });
    parts.set(id, order);
    handOvers.set(
      id,
      used.map((link) => ({
        from: serviceNames.get(link.from.id) ?? link.from.title,
        to: serviceNames.get(link.to.id) ?? link.to.title,
        via: link.types.length
          ? link.types.join(', ')
          : link.entry
            ? `${fileOwner(link.entry)}.${link.entry.name}()`
            : link.to.title,
      })),
    );
    for (const scenario of order) flowOf.set(scenario.id, id);
  }
  return {
    scenarios: scenarios.flatMap((s) =>
      merged.has(s.id) ? [merged.get(s.id)!] : flowOf.has(s.id) ? [] : [s],
    ),
    flowOf,
    parts,
    serviceNames,
    handOvers,
  };
}

/** The hand-over of an event between services, drawn as one more step of the flow. */
function handOver(link: Link, snapshots: Snapshot[]): Step {
  const sender = endpoint(link.step.label, 0)!;
  const entry = link.entry!;
  return {
    id: `${FLOW_PREFIX}${link.step.id}->${link.to.id}`,
    from: link.step.from,
    to: firstCall(link.to)?.from ?? link.step.to,
    label: `${sender.owner}.${sender.name} -> ${fileOwner(entry)}.${entry.name}`,
    description: t(
      'Delivers {0} to {1}',
      link.types.join(', ') || t('the message'),
      evidenceService(snapshots, entry.evidence)?.name ?? t('the next service'),
    ),
    kind: 'event',
    change: 'unchanged',
    branch: '',
    confidence: 'inferred',
    evidence: [entry.evidence],
  };
}

function flowSummary(order: [Scenario, string | undefined][]) {
  return order
    .map(([scenario, name], i) => {
      return `## ${i + 1}. ${scenario.title}${name ? ` · ${name}` : ''}\n\n${reviewDescription(scenario.summary, 'scenario')}`;
    })
    .join('\n\n');
}

/**
 * Changes of the flows since the last review, from the changes of their parts; `previous` is
 * the flow as it was, so its description and steps compare block by block.
 */
export function flowChanges(
  linked: LinkedScenarios,
  changes: Map<string, ScenarioChange>,
): Map<string, ScenarioChange> {
  const result = new Map<string, ScenarioChange>();
  for (const [id, order] of linked.parts) {
    const own = order.map((part) => changes.get(part.id));
    if (!own.some(Boolean)) continue;
    const flow = linked.scenarios.find((s) => s.id === id)!;
    const before = order.flatMap((part, i): [Scenario, string | undefined][] =>
      own[i]?.kind === 'added'
        ? []
        : [[own[i]?.previous ?? part, linked.serviceNames.get(part.id)]],
    );
    const steps = new Map<string, RevisionChange>();
    for (const change of own) change?.steps.forEach((value, key) => steps.set(key, value));
    result.set(id, {
      kind: own.every((change) => change?.kind === 'added') ? 'added' : 'modified',
      previous: before.length
        ? {
            ...flow,
            summary: flowSummary(before),
            steps: before.flatMap(([s]) => s.steps),
          }
        : undefined,
      steps,
      removed: own.flatMap((change) => change?.removed ?? []),
    });
  }
  return result;
}
