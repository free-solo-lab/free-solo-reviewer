import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PullRequestPreview } from '../shared/pull-request-workflow.js';
import type { Snapshot } from '../shared/model.js';
import { ensureReviewWorkflow } from '../shared/review-workflow.js';
import { fileViewScope } from '../shared/viewed-files.js';
import { t } from '../shared/i18n.js';
import { AppError, git } from './process.js';
import {
  changedFiles,
  workingSources,
  readSource,
  createSnapshot,
  contentFingerprint,
} from './repository.js';
import { GitHubApiError, type GitHubGateway } from './github.js';
import { Store } from './store.js';
import { snapshotDiff } from './snapshot-diff.js';
import { pullRequestDescription } from '../shared/review-description.js';

/**
 * The branch a new pull request goes out on: the local branch's own name, or that name with a
 * number when GitHub already has such a branch, since publishing never overwrites one.
 */
export async function freeBranch(
  path: string,
  local: string | undefined,
  base: string,
  id: string,
): Promise<string> {
  const name = (local ?? '').replace(/[^\w./-]/g, '-').replace(/^[-/.]+|[-/.]+$/g, '');
  if (!name || name === base || name === 'HEAD') return `changes-${id.slice(0, 8)}`;
  // Offline, the name is tried as is; a taken one makes the push fail, not overwrite.
  const taken = new Set(
    (await git(path, ['ls-remote', '--heads', 'origin']).catch(() => ''))
      .split('\n')
      .map((line) => line.split('\trefs/heads/')[1])
      .filter((ref): ref is string => !!ref),
  );
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${name}-${id.slice(0, 8)}`;
}

/** Only what was done goes out; review notes and the fix log stay in the app. */
const prDescriptionOf = (session: {
  title: string;
  run?: { result: { summary: string } } | null;
}) => pullRequestDescription(session.run?.result.summary ?? '') || session.title;

/** Publication uses a separate branch/index: unrelated working and staged files stay local. */
export class PullRequestWorkflow {
  constructor(
    private store: Store,
    private github: GitHubGateway,
    private dataDir: string,
  ) {}
  private context(sessionId: string, repoId: string) {
    const session = this.store.session(sessionId),
      repo = this.store.repository(repoId);
    const snapshot = session?.snapshots.find((s) => s.repoId === repoId);
    if (!session || !repo || !snapshot) throw new AppError(t('Repository not found.'), 404);
    return { session, repo, snapshot };
  }
  async prepare(sessionId: string, repoId: string): Promise<PullRequestPreview> {
    const { session, repo, snapshot } = this.context(sessionId, repoId);
    if ((!snapshot.local && !snapshot.working) || repo.slug.startsWith('local/'))
      throw new AppError(t('A local review with a GitHub remote is required.'), 400);
    const existing = this.store
      .pullRequestPreviews(sessionId)
      .find((p) => p.repoId === repoId && p.snapshotId === snapshot.id && p.state !== 'complete');
    // A prepared preview takes the review's current title and description: edits in the dialog
    // are kept only once publishing starts, and a sent one stays exactly as it was sent.
    if (existing?.state === 'prepared') {
      existing.title = session.title;
      existing.body = prDescriptionOf(session);
      existing.account = repo.githubUser ?? this.store.githubUser() ?? undefined;
      // Earlier versions named the branch reviewer/<branch>-<id>; nothing was pushed yet.
      if (!existing.existingPr && existing.branch.startsWith('reviewer/'))
        existing.branch = await freeBranch(
          repo.path,
          snapshot.local?.branchName,
          existing.base,
          existing.id,
        );
      this.store.savePullRequestPreview(existing);
    }
    if (
      existing?.state === 'pushed' &&
      !existing.existingPr &&
      existing.branch.startsWith('reviewer/')
    )
      return {
        ...existing,
        suggestedBranch: await freeBranch(
          repo.path,
          snapshot.local?.branchName,
          existing.base,
          existing.id,
        ),
      };
    if (existing) return existing;
    const initial =
      ensureReviewWorkflow(session).initial.snapshots.find((s) => s.repoId === repoId) ?? snapshot;
    if (!initial.local && !snapshot.pr)
      throw new AppError(t('The initial local base is unavailable.'), 409);
    const base = snapshot.pr?.baseRefName ?? initial.local!.baseRef.replace(/^origin\//, '');
    if (base === 'HEAD')
      throw new AppError(t('Choose the project base branch before creating a PR.'), 409);
    await git(repo.path, ['check-ref-format', `refs/heads/${base}`]);
    const parent = snapshot.pr
      ? snapshot.pr.headRefOid
      : (
          await git(repo.path, ['merge-base', initial.local!.baseCommit, initial.local!.headCommit])
        ).trim();
    const published = snapshot.pr
      ? await createSnapshot(repo, snapshot.pr.number, join(this.dataDir, 'snapshots'), this.github)
      : undefined;
    if (published?.pr?.state && published.pr.state !== 'open')
      throw new AppError(t('The PR is already closed.'), 409);
    if (published && published.headSha !== parent)
      throw new AppError(t('The publication branch changed. Nothing was overwritten.'), 409);
    const files = published
      ? await snapshotDiff(published, snapshot)
      : await changedFiles(
          { ...repo, path: snapshot.local!.gitDir },
          initial.mergeBase,
          snapshot.headSha,
        );
    if (!files.length) throw new AppError(t('There are no reviewed code changes to publish.'), 409);
    const working = await workingSources(repo);
    if (contentFingerprint(working.sources) !== snapshot.contentHash)
      throw new AppError(
        t('The working folder changed. Refresh the review before publishing.'),
        409,
      );
    const id = randomUUID();
    const body = prDescriptionOf(session);
    const preview: PullRequestPreview = {
      id,
      existingPr: snapshot.pr?.number,
      sessionId,
      repoId,
      snapshotId: snapshot.id,
      branch:
        snapshot.pr?.headRefName ??
        (await freeBranch(repo.path, snapshot.local?.branchName, base, id)),
      base,
      title: session.title,
      body,
      // Who would open it now: the repository's account, else the one chosen in the app.
      account: repo.githubUser ?? this.store.githubUser() ?? undefined,
      files: files.flatMap((f) =>
        f.oldPath && f.oldPath !== f.path ? [f.oldPath, f.path] : [f.path],
      ),
      fingerprint: working.fingerprint,
      parent,
      state: 'prepared',
    };
    this.store.savePullRequestPreview(preview);
    return preview;
  }
  async create(
    sessionId: string,
    id: string,
    title: string,
    body: string,
    account?: string,
    branch?: string,
  ) {
    const preview = this.store.pullRequestPreview(id);
    if (!preview || preview.sessionId !== sessionId)
      throw new AppError(t('The PR preview is unavailable.'), 404);
    const { session, repo, snapshot } = this.context(sessionId, preview.repoId);
    if (!this.github.createPullRequest || !this.github.findPullRequest)
      throw new AppError(t('PR publication is unavailable.'), 501);
    if (preview.state === 'complete') return { session, preview };
    // Until GitHub has the pull request, it may go out on another branch; a branch an earlier
    // attempt pushed stays on GitHub, and the commit is pushed again under the new name.
    if (
      branch &&
      branch !== preview.branch &&
      !preview.existingPr &&
      (preview.state === 'prepared' || preview.state === 'pushed')
    ) {
      if (branch === preview.base)
        throw new AppError(t('Choose a branch other than the base branch.'), 422);
      await git(repo.path, ['check-ref-format', `refs/heads/${branch}`]).catch(() => {
        throw new AppError(t('This is not a valid branch name.'), 422);
      });
      preview.branch = branch;
      if (preview.state === 'pushed') preview.state = 'committed';
      this.store.savePullRequestPreview(preview);
    }
    // A branch already pushed has no pull request yet: its text and author can still change.
    if (preview.state === 'pushed' || preview.state === 'committed') {
      preview.title = title;
      preview.body = body;
      preview.account = account;
      this.store.savePullRequestPreview(preview);
    }
    if (preview.state === 'prepared') {
      if (
        snapshot.id !== preview.snapshotId ||
        (await workingSources(repo)).fingerprint !== preview.fingerprint
      )
        throw new AppError(
          t('The working folder changed. Refresh the review before publishing.'),
          409,
        );
      preview.title = title;
      preview.body = body;
      preview.account = account;
      this.store.savePullRequestPreview(preview);
      const temp = await mkdtemp(join(tmpdir(), 'reviewer-publish-'));
      const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index') };
      try {
        await git(repo.path, ['read-tree', preview.parent], { env });
        for (const path of preview.files) {
          if (!snapshot.headFiles.includes(path)) {
            await git(repo.path, ['update-index', '--force-remove', '--', path], { env });
            continue;
          }
          const text = await readSource(snapshot, { side: 'head', path });
          const blob = (
            await git(repo.path, ['hash-object', '-w', '--stdin'], { input: text, env })
          ).trim();
          const entry = (await git(repo.path, ['ls-tree', preview.parent, '--', path])).trim();
          const mode = entry.startsWith('100755') ? '100755' : '100644';
          await git(repo.path, ['update-index', '--add', '--cacheinfo', mode, blob, path], { env });
        }
        const tree = (await git(repo.path, ['write-tree'], { env })).trim();
        preview.commit = (
          await git(repo.path, ['commit-tree', tree, '-p', preview.parent], {
            env,
            input: preview.title + '\n',
          })
        ).trim();
        // Persist the commit before exposing the branch, so retry uses exactly this source.
        preview.state = 'committed';
        this.store.savePullRequestPreview(preview);
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    }
    if (preview.state === 'committed') {
      if (preview.existingPr) {
        const remote = await this.github.pull(repo.slug, preview.existingPr);
        if (remote.state && remote.state !== 'open')
          throw new AppError(t('The PR is already closed.'), 409);
        if (remote.headRefOid !== preview.parent && remote.headRefOid !== preview.commit)
          throw new AppError(t('The publication branch changed. Nothing was overwritten.'), 409);
      }
      const ref = `refs/reviewer-publications/${preview.id}`;
      const current = (await git(repo.path, ['rev-parse', '--verify', ref]).catch(() => '')).trim();
      if (current && current !== preview.commit)
        throw new AppError(t('The publication branch changed. Nothing was overwritten.'), 409);
      if (!current) await git(repo.path, ['update-ref', ref, preview.commit!, '0'.repeat(40)]);
      // Never force-push. Retrying an already accepted push is a no-op.
      await git(repo.path, ['push', 'origin', `${ref}:refs/heads/${preview.branch}`]);
      preview.state = 'pushed';
      this.store.savePullRequestPreview(preview);
    }
    const marker = `<!-- reviewer-publication:${preview.id} -->`;
    let pr = preview.existingPr
      ? await this.github.pull(repo.slug, preview.existingPr)
      : await this.github.findPullRequest(repo.slug, preview.branch, preview.base);
    if (pr && !preview.existingPr && !pr.body.includes(marker))
      throw new AppError(t('This branch already has a different PR. Nothing was duplicated.'), 409);
    if (!pr) {
      if (preview.state === 'uncertain')
        throw new AppError(
          t('GitHub has not confirmed the previous publication yet. Check again before retrying.'),
          409,
        );
      preview.state = 'uncertain';
      this.store.savePullRequestPreview(preview);
      try {
        pr = await this.github.createPullRequest(
          repo.slug,
          {
            head: preview.branch,
            base: preview.base,
            title: preview.title,
            body: preview.body + '\n\n' + marker,
          },
          preview.account,
        );
      } catch (error) {
        if (
          error instanceof GitHubApiError &&
          error.httpStatus >= 400 &&
          error.httpStatus < 500 &&
          ![408, 429].includes(error.httpStatus)
        ) {
          preview.state = 'pushed';
          this.store.savePullRequestPreview(preview);
        }
        throw error;
      }
      preview.pullRequest = pr;
      this.store.savePullRequestPreview(preview);
    }
    if (pr.headRefOid !== preview.commit)
      throw new AppError(t('The published code differs from the reviewed version.'), 409);
    const remote = await createSnapshot(
      repo,
      pr.number,
      join(this.dataDir, 'snapshots'),
      this.github,
    );
    // Keep the project and immutable local history. Publication alone never calls Codex.
    remote.reviewLineage = snapshot.reviewLineage;
    const checkout = await workingSources(repo);
    if (contentFingerprint(checkout.sources) === remote.contentHash)
      remote.workspaceHead = checkout.headCommit;
    const fresh = this.store.session(sessionId)!;
    ensureReviewWorkflow(fresh).versions.push(snapshot);
    fresh.snapshots = fresh.snapshots.map((s) => (s.repoId === repo.id ? remote : s));
    this.transferMarks(sessionId, snapshot, remote);
    for (const draft of this.store.drafts(sessionId).filter((d) => d.snapshotId === snapshot.id))
      this.store.saveDraft({ ...draft, snapshotId: remote.id, headSha: remote.headSha });
    this.store.saveSession(fresh);
    preview.state = 'complete';
    preview.pullRequest = pr;
    this.store.savePullRequestPreview(preview);
    return { session: fresh, preview };
  }
  private transferMarks(sessionId: string, before: Snapshot, after: Snapshot) {
    const oldScope = fileViewScope(before, sessionId),
      scope = fileViewScope(after, sessionId);
    for (const mark of this.store.viewedFiles().filter((m) => m.scope === oldScope)) {
      const parts = JSON.parse(mark.id);
      parts[0] = scope;
      this.store.saveViewedFile({ ...mark, scope, id: JSON.stringify(parts) });
    }
    for (const mark of this.store.viewedMethods().filter((m) => m.scope === oldScope)) {
      const parts = JSON.parse(mark.id);
      parts[0] = scope;
      this.store.saveViewedMethod({ ...mark, scope, id: JSON.stringify(parts) });
    }
  }
}
