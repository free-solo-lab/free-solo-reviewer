import { afterAll, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../server/process';
import { freeBranch } from '../server/pull-request-workflow';

const cleanup: string[] = [];
afterAll(() => Promise.all(cleanup.map((path) => rm(path, { recursive: true, force: true }))));

it('names the pull request branch after the local one, with a number when GitHub has it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reviewer-branch-'));
  cleanup.push(root);
  const origin = join(root, 'origin.git'),
    work = join(root, 'work');
  await git(root, ['init', '--bare', origin]);
  await git(root, ['init', '-b', 'main', work]);
  await git(work, ['config', 'user.email', 'test@example.com']);
  await git(work, ['config', 'user.name', 'Test']);
  await writeFile(join(work, 'a.txt'), 'a\n');
  await git(work, ['add', '.']);
  await git(work, ['commit', '-m', 'init']);
  await git(work, ['remote', 'add', 'origin', origin]);
  expect(await freeBranch(work, 'ft/fix-after-qa', 'main', 'abcdef123456')).toBe('ft/fix-after-qa');
  await git(work, ['push', 'origin', 'HEAD:refs/heads/ft/fix-after-qa']);
  await git(work, ['push', 'origin', 'HEAD:refs/heads/ft/fix-after-qa-2']);
  expect(await freeBranch(work, 'ft/fix-after-qa', 'main', 'abcdef123456')).toBe(
    'ft/fix-after-qa-3',
  );
  // Work done right on the base branch gets a branch of its own.
  expect(await freeBranch(work, 'main', 'main', 'abcdef123456')).toBe('changes-abcdef12');
  expect(await freeBranch(work, undefined, 'main', 'abcdef123456')).toBe('changes-abcdef12');
});
