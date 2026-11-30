import { expect, it } from 'vitest';
import { uiItems } from '../shared/ui-items';
import type { ChangeCard, Finding, Snapshot } from '../shared/model';

const file = (path: string, extra: Record<string, unknown> = {}) => ({
  path,
  status: 'M',
  patch: '',
  addedLines: [1],
  removedLines: [],
  ...extra,
});
const snapshot = {
  id: 'snap',
  repoId: 'web',
  files: [
    file('src/app/overview/overview.component.ts'),
    file('src/app/overview/overview.component.html'),
    file('src/app/overview/overview.component.scss'),
    file('src/app/list/list.component.html'),
    file('src/app/list/list.component.spec.ts'),
    file('src/app/old/old.component.html', { status: 'D' }),
    file('server/src/Order.kt'),
  ],
} as unknown as Snapshot;
const card = (path: string, risk: ChangeCard['risk'], ui = true): ChangeCard => ({
  id: path,
  name: path.split('/').pop()!,
  evidence: { repoId: 'web', side: 'head', path, startLine: 1, endLine: 1 },
  kind: 'logic',
  risk,
  text: `changes ${path}`,
  ui,
});

it('groups the files of one component and puts the riskiest components first', () => {
  const finding = {
    id: 'f',
    severity: 'high',
    title: 'Broken filter',
    evidence: [
      {
        repoId: 'web',
        side: 'head',
        path: 'src/app/list/list.component.html',
        startLine: 3,
        endLine: 3,
      },
    ],
  } as unknown as Finding;
  const items = uiItems(
    [snapshot],
    [
      card('src/app/overview/overview.component.html', 'check'),
      card('src/app/overview/overview.component.ts', 'none'),
      card('server/src/Order.kt', 'high', false),
    ],
    [finding],
  );
  expect(items.map((item) => [item.title, item.risk, item.paths.length])).toEqual([
    ['list.component', 'high', 1],
    ['overview.component', 'check', 3],
    ['old.component', 'none', 1],
  ]);
  expect(items[0].findings).toEqual([finding]);
  expect(items[1].cards.map((c) => c.risk)).toEqual(['check', 'none']);
  expect(items[1].folder).toBe('src/app/overview');
});

it('has no items for a review without user interface files', () => {
  expect(uiItems([{ ...snapshot, files: [file('server/src/Order.kt')] } as Snapshot])).toEqual([]);
});
