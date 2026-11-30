import { expect, it } from 'vitest';
import { interfacePrompt, interfaceUnits, parseInterface } from '../server/interface-overview';
import type { ChangeUnit } from '../shared/change-units';
import type { ChangeCard } from '../shared/model';

const unit = (key: string, path: string, ui = true): ChangeUnit => ({
  key,
  name: path.split('/').pop()!,
  evidence: { repoId: 'web', side: 'head', path, startLine: 10, endLine: 10 },
  diff: ['+10 <mat-checkbox>Test terminals</mat-checkbox>'],
  ui,
});
const card = (id: string, text: string, ui = true): ChangeCard => ({
  id,
  name: id,
  evidence: { repoId: 'web', side: 'head', path: id, startLine: 10, endLine: 10 },
  kind: 'logic',
  risk: 'none',
  text,
  ui,
});
const units = [
  unit('a', 'src/overview.component.html'),
  unit('b', 'src/overview.component.ts'),
  unit('c', 'server/Order.kt', false),
];
const items = interfaceUnits(units, [
  card('a', 'A checkbox for test terminals appears.'),
  card('b', 'Test terminals are left out by default.'),
  card('c', 'Server logic', false),
]);

it('asks about the interface units with their descriptions and diffs only', () => {
  expect(items.map(({ unit }) => unit.key)).toEqual(['a', 'b']);
  const prompt = interfacePrompt(items);
  expect(prompt).toContain('### U1 src/overview.component.html');
  expect(prompt).toContain('Description: A checkbox for test terminals appears.');
  expect(prompt).toContain('+10 <mat-checkbox>');
  expect(prompt).not.toContain('Server logic');
});

it('turns the answer into changes with the lines of their units', () => {
  const overview = parseInterface(
    {
      summary: ' Test terminals can be shown or hidden. ',
      changes: [
        {
          title: 'Filter by test terminals',
          text: 'A checkbox hides test terminals.',
          details: '- Off by default',
          risk: 'check',
          units: ['U1', 'U2', 'U9'],
        },
      ],
    },
    items,
  )!;
  expect(overview.summary).toBe('Test terminals can be shown or hidden.');
  expect(overview.changes).toHaveLength(1);
  expect(overview.changes[0]).toMatchObject({
    title: 'Filter by test terminals',
    risk: 'check',
    details: '- Off by default',
  });
  expect(overview.changes[0].evidence.map((ref) => ref.path)).toEqual([
    'src/overview.component.html',
    'src/overview.component.ts',
  ]);
  expect(parseInterface({ summary: 1 }, items)).toBeUndefined();
});
