import { useState } from 'react';
import type { ChangedFile, Evidence } from '../shared/model';
import { t } from '../shared/i18n';

export interface PictureVersion {
  label?: string;
  url: string;
}

/**
 * The versions of a picture to show for a file: a changed picture as it was and as it is, an
 * added one as it is, a removed one as it was.
 */
export function pictureVersions(
  evidence: Pick<Evidence, 'repoId' | 'side' | 'path'>,
  changed: ChangedFile | undefined,
  url: (side: Evidence['side'], path: string) => string,
): PictureVersion[] {
  // Git's letters (A, M, D, R…) and GitHub's words both occur.
  const status = changed?.status.toLowerCase() ?? '';
  if (!changed || status === 'unchanged') return [{ url: url(evidence.side, evidence.path) }];
  if (status === 'a' || status === 'added') return [{ url: url('head', changed.path) }];
  if (status === 'd' || status === 'removed' || status === 'deleted')
    return [{ url: url('base', changed.oldPath ?? changed.path) }];
  return [
    { label: t('Before'), url: url('base', changed.oldPath ?? changed.path) },
    { label: t('After'), url: url('head', changed.path) },
  ];
}

function Picture({ version, alt }: { version: PictureVersion; alt: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="picture-file-version">
      {version.label && <figcaption>{version.label}</figcaption>}
      {failed ? (
        <p className="picture-file-error" role="alert">
          {t('The picture could not be loaded.')}
        </p>
      ) : (
        <img src={version.url} alt={alt} onError={() => setFailed(true)} />
      )}
    </figure>
  );
}

/** An image file of the review, shown as the picture instead of its bytes. */
export function PictureFile({ path, versions }: { path: string; versions: PictureVersion[] }) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return (
    <div className="picture-file" role="region" aria-label={name}>
      {versions.map((version) => (
        <Picture key={version.url} version={version} alt={name} />
      ))}
    </div>
  );
}
