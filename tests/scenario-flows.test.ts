import { describe, expect, it } from 'vitest';
import type { IndexedMethod, Scenario, Snapshot, SourceIndex } from '../shared/model';
import { flowChanges, linkScenarios, parameterTypes } from '../shared/scenario-flows';
import type { ScenarioChange } from '../shared/scenario-changes';

const repoId = 'repo';
const producerPath = 'apps/extractor/src/main/kotlin/CDCEventsSender.kt';
const listenerPath = 'apps/extractor/src/main/kotlin/DomainConfigListener.kt';
const handlerPath = 'apps/veriflex/src/main/kotlin/ProviderHandler.kt';
const otherPath = 'apps/billing/src/main/kotlin/BillingController.kt';
const ref = (path: string, line = 1) => ({
  repoId,
  side: 'head' as const,
  path,
  startLine: line,
  endLine: line + 2,
});
const snapshots = [
  {
    id: 'snap',
    repoId,
    repoName: 'backoffice',
    headFiles: [
      'apps/extractor/build.gradle.kts',
      'apps/veriflex/build.gradle.kts',
      'apps/billing/build.gradle.kts',
      producerPath,
      listenerPath,
      handlerPath,
      otherPath,
    ],
    baseFiles: [],
    files: [],
  },
] as unknown as Snapshot[];
const method = (path: string, name: string, signature: string): IndexedMethod => ({
  name,
  signature,
  annotations: [],
  calls: [],
  evidence: ref(path),
});
const indexes = [
  {
    repoId,
    side: 'head',
    methods: [
      method(
        listenerPath,
        'listen',
        '@KafkaListener(topics = ["x"]) fun listen(messages: List<ConsumerRecord<String, HistoricalCommit>>, ack: Acknowledgment)',
      ),
      method(producerPath, 'sendEvent', 'fun sendEvent(event: CDCEvent)'),
      method(handlerPath, 'handle', 'override fun handle(cdcEvents: List<CDCEvent>)'),
      method(otherPath, 'charge', 'fun charge(request: ChargeRequest)'),
    ],
  },
] as unknown as SourceIndex[];
const step = (
  id: string,
  label: string,
  path: string,
  kind: Scenario['steps'][number]['kind'] = 'call',
) => ({
  id,
  from: repoId,
  to: repoId,
  label,
  kind,
  change: 'modified' as const,
  branch: '',
  confidence: 'extracted' as const,
  evidence: [ref(path)],
});
const scenario = (id: string, title: string, steps: Scenario['steps']): Scenario => ({
  id,
  title,
  summary: `### Goal\n\n${title}.`,
  confidence: 'extracted',
  services: [repoId],
  evidence: steps.flatMap((s) => s.evidence),
  steps,
});
const publish = scenario('publish', 'Publish provider changes', [
  step('publish.1', 'DomainConfigListener.listen -> CDCEventsSender.sendEvent', listenerPath),
  step('publish.2', 'CDCEventsSender.sendEvent -> KafkaTemplate.send', producerPath, 'event'),
  step('publish.3', 'DomainConfigListener.listen -> Acknowledgment.acknowledge', listenerPath),
]);
const save = scenario('save', 'Save provider category', [
  step('save.1', 'ProviderHandler.handle -> ProviderRepository.saveBatch', handlerPath),
]);
const billing = scenario('billing', 'Charge a payment', [
  step('billing.1', 'BillingController.charge -> PaymentClient.pay', otherPath),
]);

describe('end-to-end scenarios', () => {
  it('reads the message types a method takes, without containers and annotations', () => {
    expect(
      parameterTypes({
        name: 'listen',
        signature:
          '@KafkaListener(topics = ["x"]) fun listen(@Payload messages: List<ConsumerRecord<String, HistoricalCommit>>, ack: Acknowledgment)',
      }),
    ).toEqual(['HistoricalCommit']);
    expect(
      parameterTypes({ name: 'handle', signature: 'public void handle(List<CDCEvent> events)' }),
    ).toEqual(['CDCEvent']);
  });

  it('joins the scenario that sends an event with the one that receives its type', () => {
    const linked = linkScenarios([save, billing, publish], indexes, snapshots);
    expect(linked.scenarios.map((s) => s.title)).toEqual([
      'Publish provider changes → Save provider category',
      'Charge a payment',
    ]);
    const flow = linked.scenarios[0];
    expect(flow.id).toBe('flow:publish');
    // The receiving service runs right after the event that reaches it.
    expect(flow.steps.map((s) => s.id)).toEqual([
      'publish.1',
      'publish.2',
      'flow:publish.2->save',
      'save.1',
      'publish.3',
    ]);
    expect(flow.steps[2]).toMatchObject({
      kind: 'event',
      label: 'CDCEventsSender.sendEvent -> ProviderHandler.handle',
      description: 'Доставляет CDCEvent в veriflex',
      confidence: 'inferred',
    });
    expect(flow.summary).toContain('## 1. Publish provider changes · extractor');
    expect(flow.summary).toContain('## 2. Save provider category · veriflex');
    expect(linked.flowOf.get('save')).toBe('flow:publish');
  });

  it('joins a call that lands on the entry method of another service', () => {
    const caller = scenario('order', 'Create an order', [
      step('order.1', 'DomainConfigListener.listen -> BillingController.charge', listenerPath),
    ]);
    const linked = linkScenarios([caller, billing], indexes, snapshots);
    expect(linked.scenarios.map((s) => s.steps.map((x) => x.id))).toEqual([
      ['order.1', 'billing.1'],
    ]);
  });

  it('follows the hand-over the analysis names even when the message types differ', () => {
    const json = scenario('json', 'Publish as JSON', [
      {
        ...step('json.1', 'BillingController.charge -> KafkaTemplate.send', otherPath, 'event'),
        next: `${repoId}:head:${handlerPath}:handle:override fun handle(cdcEvents: List<CDCEvent>)`,
      },
    ]);
    const linked = linkScenarios([json, save], indexes, snapshots);
    expect(linked.scenarios.map((s) => s.steps.map((x) => x.id))).toEqual([
      ['json.1', 'flow:json.1->save', 'save.1'],
    ]);
    expect(linked.handOvers.get('flow:json')).toEqual([
      { from: 'billing', to: 'veriflex', via: 'ProviderHandler.handle()' },
    ]);
  });

  it('keeps scenarios apart when nothing is handed over', () => {
    const linked = linkScenarios([save, billing], indexes, snapshots);
    expect(linked.scenarios).toEqual([save, billing]);
    expect(linked.flowOf.size).toBe(0);
  });

  it('marks a flow changed when one of its parts changed', () => {
    const linked = linkScenarios([publish, save], indexes, snapshots);
    const previous = { ...save, summary: '### Goal\n\nOld goal.' };
    const changes = new Map<string, ScenarioChange>([
      [
        'save',
        { kind: 'modified', previous, steps: new Map([['save.1', 'modified']]), removed: [] },
      ],
    ]);
    const flow = flowChanges(linked, changes).get('flow:publish')!;
    expect(flow.kind).toBe('modified');
    expect(flow.steps.get('save.1')).toBe('modified');
    expect(flow.previous?.summary).toContain('Old goal.');
    expect(flow.previous?.summary).toContain('Publish provider changes.');
  });
});
