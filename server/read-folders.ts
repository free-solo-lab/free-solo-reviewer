import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { AppError } from './process.js';
import { t } from '../shared/i18n.js';

const MAX_FOLDERS = 10;

/** Whether `path` is `folder` or lies inside it. */
const within = (path: string, folder: string) => {
  const rest = relative(folder, path);
  return !rest || (!rest.startsWith('..') && !isAbsolute(rest));
};

/**
 * A folder Codex may read while fixing a repository: an existing directory, given as an absolute
 * path, that is not the whole disk or home folder, a hidden folder such as ~/.ssh, or the app's
 * own data. Returns its real path.
 */
export async function readFolder(path: string, forbidden: string[] = []) {
  if (!isAbsolute(path)) throw new AppError(t('Enter the full path of the folder.'), 422);
  const real = await realpath(path).catch(() => {
    throw new AppError(t('Folder {0} was not found.', path), 422);
  });
  if (!(await stat(real)).isDirectory()) throw new AppError(t('{0} is not a folder.', path), 422);
  const home = await realpath(homedir()).catch(() => homedir());
  if (real === sep || real === home || real.split(sep).some((part) => part.startsWith('.')))
    throw new AppError(t('Codex cannot be given folder {0}: choose a project folder.', path), 422);
  for (const folder of forbidden)
    if (within(real, folder) || within(folder, real))
      throw new AppError(
        t('Codex cannot be given folder {0}: choose a project folder.', path),
        422,
      );
  return real;
}

export async function readFolders(paths: string[], forbidden: string[] = []) {
  if (paths.length > MAX_FOLDERS)
    throw new AppError(t('At most {0} folders can be given to Codex.', MAX_FOLDERS), 422);
  const folders = await Promise.all(paths.map((path) => readFolder(path.trim(), forbidden)));
  return [...new Set(folders)];
}

/**
 * Folders the user names by absolute path in a task or an answer: naming one is letting Codex
 * read it. Paths that are not acceptable folders, or lie inside `inside`, are left out.
 */
export async function namedFolders(text: string, inside: string, forbidden: string[] = []) {
  const paths = [...text.matchAll(/(?:^|[\s"'`(<«])(\/[^\s"'`)>»]+)/g)].map((match) =>
    match[1].replace(/[.,;:!?]+$/, ''),
  );
  const found: string[] = [];
  for (const path of new Set(paths)) {
    const folder = await readFolder(path, forbidden).catch(() => undefined);
    if (folder && !within(folder, inside) && !within(inside, folder) && !found.includes(folder))
      found.push(folder);
  }
  return found;
}
