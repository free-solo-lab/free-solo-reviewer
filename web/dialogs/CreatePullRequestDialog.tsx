import { useEffect, useState } from 'react';
import type { PullRequestPreview } from '../../shared/pull-request-workflow';
import type { ReviewSession } from '../../shared/model';
import { api } from '../api';
import { hydrateSession } from '../sessions';
import { Dialog, DialogClose, DialogTitle } from '../ui/Dialog';
import { IconButton } from '../icons';
import { Markdown } from '../Markdown';
import { useWorkspace } from '../workspace/state';
import { useGitHubAccounts } from '../queries';
import { t } from '../../shared/i18n';
import { errorMessage } from '../../shared/errors';
export function CreatePullRequestDialog({ onClose }: { onClose: () => void }) {
  const { sessionData, setSession, refreshLists } = useWorkspace();
  const local = sessionData!.snapshots.filter((s) => s.local || s.working);
  const [repoId, setRepoId] = useState(local[0]?.repoId ?? ''),
    [preview, setPreview] = useState<PullRequestPreview | null>(null);
  const [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [previewBody, setPreviewBody] = useState(false),
    [account, setAccount] = useState(''),
    [branch, setBranch] = useState('');
  const github = useGitHubAccounts().data;
  // Who opens the pull request: chosen here, else who would open it now.
  const author = account || preview?.account || github?.current || '';
  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    setBusy(true);
    void api<PullRequestPreview>(`/sessions/${sessionData!.id}/pull-request/prepare`, 'POST', {
      repoId,
    })
      .then((p) => {
        if (active) {
          setPreview(p);
          setTitle(p.title);
          setBody(p.body);
          setBranch(p.suggestedBranch ?? p.branch);
        }
      })
      .catch((e) => active && setError(errorMessage(e)))
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [repoId]);
  // Until GitHub has the pull request, its text and author can change; a branch pushed by an
  // earlier attempt is published with them on the next one.
  const editable =
    !!preview && !preview.existingPr && ['prepared', 'pushed'].includes(preview.state);
  const locked = busy || !editable;
  return (
    <Dialog
      onClose={onClose}
      className="modal create-pr-modal"
      // Publishing cannot be left halfway; preparing the branch can.
      dismissible={!(busy && preview)}
      closeOnOutsideClick={false}
    >
      <div className="section-heading">
        <DialogTitle>
          {t(local.some((s) => s.working) ? 'Publish fixes' : 'Create pull request')}
        </DialogTitle>
        <DialogClose asChild>
          <IconButton
            icon="close"
            label={t('Close')}
            tooltip={false}
            disabled={busy && !!preview}
          />
        </DialogClose>
      </div>
      {/* Where it goes: the service, and its branch into the base, like the review's tabs row. */}
      <div className="create-pr-target">
        {local.length > 1 ? (
          <select
            value={repoId}
            disabled={busy}
            aria-label={t('Repository')}
            onChange={(e) => setRepoId(e.target.value)}
          >
            {local.map((s) => (
              <option key={s.repoId} value={s.repoId}>
                {s.repoName}
              </option>
            ))}
          </select>
        ) : (
          <strong>{local[0]?.repoName}</strong>
        )}
        {preview && (
          <span className="create-pr-branch">
            {editable ? (
              <input
                aria-label={t('Branch of the pull request')}
                title={t('The branch the pull request goes out on')}
                value={branch}
                disabled={busy}
                spellCheck={false}
                onChange={(e) => setBranch(e.target.value)}
              />
            ) : (
              <code>{preview.branch}</code>
            )}
            <code>→ {preview.base}</code>
          </span>
        )}
      </div>
      {preview && preview.state === 'pushed' && branch.trim() !== preview.branch && (
        <p className="create-pr-note">
          {t(
            'Branch {0} is already on GitHub from an earlier attempt. The pull request opens from {1}; the old branch stays, delete it on GitHub if it is not needed.',
            preview.branch,
            branch.trim(),
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {!preview && busy && <p className="create-pr-note">{t('Preparing the branch…')}</p>}
      {preview && (
        <>
          {/* The files are for checking what goes out; folded, they keep the form short. */}
          <details className="create-pr-files">
            <summary>{t('Files in the pull request: {0}', preview.files.length)}</summary>
            <ul>
              {preview.files.map((path) => (
                <li key={path} title={path}>
                  <code>{path.split('/').pop()}</code>
                  <small>{path.split('/').slice(0, -1).join('/')}</small>
                </li>
              ))}
            </ul>
          </details>
          <label className="field-label" htmlFor="create-pr-title">
            {t('Title')}
          </label>
          <input
            id="create-pr-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={locked}
          />
          <div className="create-pr-body-heading">
            <label className="field-label" htmlFor="create-pr-body">
              {t('Description')}
            </label>
            {/* How GitHub will show the Markdown, before it goes out. */}
            <div className="view-switch" role="tablist" aria-label={t('Description view')}>
              <button
                role="tab"
                aria-selected={!previewBody}
                className={previewBody ? undefined : 'active'}
                onClick={() => setPreviewBody(false)}
              >
                {t('Text')}
              </button>
              <button
                role="tab"
                aria-selected={previewBody}
                className={previewBody ? 'active' : undefined}
                onClick={() => setPreviewBody(true)}
              >
                {t('Preview')}
              </button>
            </div>
          </div>
          {previewBody ? (
            <div className="create-pr-preview">
              {body.trim() ? (
                <Markdown>{body}</Markdown>
              ) : (
                <p className="create-pr-note">{t('The description is empty.')}</p>
              )}
            </div>
          ) : (
            <textarea
              id="create-pr-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              disabled={locked}
              rows={12}
            />
          )}
        </>
      )}
      <div className="create-pr-footer">
        {preview && !!github?.accounts.length && (
          <label className="create-pr-author" title={t('The GitHub account that opens the PR')}>
            {t('As')}
            {github.accounts.length > 1 ? (
              <select value={author} disabled={locked} onChange={(e) => setAccount(e.target.value)}>
                {github.accounts.map((login) => (
                  <option key={login} value={login}>
                    {login}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{author}</strong>
            )}
          </label>
        )}
        {preview && (
          <button
            className="primary"
            disabled={busy || !title.trim() || (editable && !branch.trim())}
            onClick={() => {
              setBusy(true);
              setError('');
              void api<{ session: ReviewSession; preview: PullRequestPreview }>(
                `/sessions/${sessionData!.id}/pull-request/create`,
                'POST',
                {
                  previewId: preview.id,
                  title,
                  body,
                  ...(author && { githubUser: author }),
                  ...(editable && branch.trim() && { branch: branch.trim() }),
                },
              )
                .then(async (value) => {
                  setSession(await hydrateSession(value.session));
                  await refreshLists();
                  onClose();
                })
                .catch(async (e) => {
                  setError(errorMessage(e));
                  try {
                    const value = await api<{
                      session: ReviewSession;
                      preview: PullRequestPreview;
                    }>(`/sessions/${sessionData!.id}/pull-request/${preview.id}`);
                    setPreview(value.preview);
                    if (value.preview.state === 'complete') {
                      setSession(await hydrateSession(value.session));
                      await refreshLists();
                      onClose();
                    }
                  } catch {
                    /* Keep the failed publication visible until it can be checked. */
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            {busy
              ? t('Publishing…')
              : preview.state === 'uncertain'
                ? t('Check publication')
                : preview.existingPr
                  ? t('Publish fixes')
                  : t('Publish pull request')}
          </button>
        )}
      </div>
    </Dialog>
  );
}
