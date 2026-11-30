import { afterAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { namedFolders, readFolders } from '../server/read-folders';

const cleanup: string[] = [];
afterAll(() => Promise.all(cleanup.map((path) => rm(path, { recursive: true, force: true }))));

it('lets Codex read project folders only', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'reviewer-folders-')));
  cleanup.push(root);
  const project = join(root, 'backoffice'),
    data = join(root, 'data'),
    hidden = join(root, '.ssh');
  await mkdir(project);
  await mkdir(join(data, 'snapshots'), { recursive: true });
  await mkdir(hidden);
  await writeFile(join(root, 'notes.txt'), 'x');
  expect(await readFolders([project, `${project}/`], [data])).toEqual([project]);
  await expect(readFolders(['backoffice'], [data])).rejects.toThrow();
  await expect(readFolders([join(root, 'missing')], [data])).rejects.toThrow();
  await expect(readFolders([join(root, 'notes.txt')], [data])).rejects.toThrow();
  await expect(readFolders([hidden], [data])).rejects.toThrow();
  // The app's own data, or a folder holding it, is never readable.
  await expect(readFolders([join(data, 'snapshots')], [data])).rejects.toThrow();
  await expect(readFolders([root], [data])).rejects.toThrow();
  await expect(readFolders(['/', homedir()], [data])).rejects.toThrow();
});

it('takes the folders the user names in a task, not files, the project itself or the app data', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'reviewer-named-')));
  cleanup.push(root);
  const backoffice = join(root, 'backoffice'),
    project = join(root, 'project'),
    data = join(root, 'data');
  await mkdir(backoffice);
  await mkdir(join(project, 'src'), { recursive: true });
  await mkdir(data);
  await writeFile(join(backoffice, 'build.gradle'), '');
  const task = `Шаг 2: ${backoffice} посмотри, как в (${join(backoffice, 'build.gradle')}), а свой код в ${join(project, 'src')}. Данные: ${data}; ссылка https://github.com/x/y и ${root}/missing.`;
  expect(await namedFolders(task, project, [data])).toEqual([backoffice]);
});
