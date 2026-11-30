import { describe, expect, it } from 'vitest';
import type { Finding, Scenario } from '../shared/model';
import { descriptionSections, scenarioFindings } from '../shared/scenario-description';

const summary = [
  '### Goal',
  'Передать категорию провайдера.',
  '### Flow',
  'Коммит проверяется по контрольной сумме.',
  '### Behavior change',
  'Событие содержит версию домена.',
  '### Errors and limitations',
  'Удаления пропускаются.',
].join('\n');

describe('scenario descriptions for review', () => {
  it('puts what changes and what may go wrong before why and how', () => {
    expect(descriptionSections(summary)?.map((section) => [section.kind, section.text])).toEqual([
      ['change', 'Событие содержит версию домена.'],
      ['risks', 'Удаления пропускаются.'],
      ['goal', 'Передать категорию провайдера.'],
      ['flow', 'Коммит проверяется по контрольной сумме.'],
    ]);
  });
  it('recognises headings written in the review language and keeps unknown ones', () => {
    const sections = descriptionSections('### Цель\nЗачем.\n### Особенности\nДеталь.');
    expect(sections?.map((section) => [section.kind, section.title])).toEqual([
      ['goal', 'Цель'],
      ['other', 'Особенности'],
    ]);
  });
  it('leaves prose without headings as it is', () => {
    expect(descriptionSections('Просто текст.')).toBeNull();
  });
  it('lists the remarks that point into the scenario code, most severe first', () => {
    const ref = (path: string, startLine: number, endLine = startLine) => ({
      repoId: 'repo',
      side: 'head' as const,
      path,
      startLine,
      endLine,
    });
    const scenario = {
      evidence: [],
      steps: [{ evidence: [ref('Processor.kt', 22, 50)] }],
    } as unknown as Scenario;
    const finding = (id: string, severity: Finding['severity'], path: string, line: number) =>
      ({ id, severity, evidence: [ref(path, line)] }) as Finding;
    expect(
      scenarioFindings(scenario, [
        finding('low', 'low', 'Processor.kt', 30),
        finding('elsewhere', 'high', 'Other.kt', 30),
        finding('high', 'high', 'Processor.kt', 45),
      ]).map((item) => item.id),
    ).toEqual(['high', 'low']);
  });
});
