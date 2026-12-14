import type { Snapshot } from './model.js';

/** Pictures a repository may hold, by extension, with the type they are served as. */
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

export function imageType(path: string): string | undefined {
  return IMAGE_TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''];
}

/** A file opened as a picture. SVG is text as well and stays code, so its changes can be read. */
export const isPictureFile = (path: string) => !!imageType(path) && !/\.svg$/i.test(path);

/**
 * The repository path of a picture a document links to: relative to the document's folder, or
 * from the repository root when it starts with `/`. Links to other sites and paths that leave the
 * repository give null.
 */
export function resolveImagePath(documentPath: string, src: string): string | null {
  const link = src.trim().replace(/[?#].*$/, '');
  if (!link || /^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(link);
  } catch {
    return null;
  }
  const folder = documentPath.includes('/')
    ? documentPath.slice(0, documentPath.lastIndexOf('/'))
    : '';
  const joined = decoded.startsWith('/') ? decoded.slice(1) : `${folder}/${decoded}`;
  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join('/');
  return path && imageType(path) ? path : null;
}

const REMOVED = /^(d|removed|deleted)$/i;

/** Whether a changed file is gone on the current side. */
export const isRemovedStatus = (status: string) => REMOVED.test(status);

/**
 * The side a file of the snapshot is opened on. Pictures are not part of the snapshot's text
 * files, so their side follows the change: the current one unless the picture was removed.
 */
export function snapshotFileSide(
  snapshot: Pick<Snapshot, 'headFiles' | 'files'>,
  path: string,
): 'head' | 'base' {
  if (snapshot.headFiles.includes(path)) return 'head';
  if (!isPictureFile(path)) return 'base';
  const changed = snapshot.files.find((file) => file.path === path);
  return changed && isRemovedStatus(changed.status) ? 'base' : 'head';
}
