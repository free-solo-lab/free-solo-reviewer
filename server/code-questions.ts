import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Codex } from '@openai/codex-sdk';
import type { CodeQuestion } from '../shared/code-questions.js';
import type { Evidence, ReviewSession, Snapshot } from '../shared/model.js';
import { renderPrompt, type PromptOverrides } from '../shared/prompt-templates.js';
import { AppError } from './process.js';
import { t } from '../shared/i18n.js';
import { codexOptions, copyAuth, removeAuth } from './provider.js';

/** A selection longer than this is cut; Codex reads the rest of the file itself. */
const MAX_LINES = 200;
const MAX_PATCH = 12_000;
const TIMEOUT_MS = 5 * 60 * 1000;

export interface CodeQuestionStore {
  codeQuestions(sessionId: string): CodeQuestion[];
  saveCodeQuestion(question: CodeQuestion): void;
  deleteCodeQuestion(id: string): void;
}
/** Runs one read-only Codex turn in the checkout and returns its answer. */
export type Asker = (prompt: string, directory: string, signal: AbortSignal) => Promise<string>;

export async function askCodex(prompt: string, directory: string, signal: AbortSignal) {
  const home = await mkdtemp(join(tmpdir(), 'review-question-'));
  try {
    await copyAuth(home);
    const config = codexOptions(home);
    // Reading the code around the selection needs the shell; the sandbox stays read-only.
    config.options.config = {
      ...config.options.config,
      features: { shell_tool: true, multi_agent: false },
    };
    const thread = new Codex(config.options).startThread({
      ...config.thread,
      workingDirectory: directory,
    });
    const { events } = await thread.runStreamed(prompt, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    let answer = '';
    for await (const event of events) {
      if (event.type === 'item.completed' && event.item.type === 'agent_message')
        answer = event.item.text;
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'turn.failed') throw new Error(event.error.message);
    }
    if (!answer.trim()) throw new Error(t('Codex finished without an answer.'));
    return answer.trim();
  } finally {
    await removeAuth(home).catch(() => undefined);
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The lines of the selection, read from the pinned copy of that code version. */
async function selectedCode(directory: string, evidence: Evidence) {
  const file = resolve(directory, evidence.path);
  if (!file.startsWith(resolve(directory) + sep)) throw new AppError(t('File not found.'), 404);
  const lines = (await readFile(file, 'utf8')).split('\n');
  const end = Math.min(evidence.endLine, evidence.startLine + MAX_LINES - 1);
  return lines
    .slice(evidence.startLine - 1, end)
    .map((line, i) => `${evidence.startLine + i}  ${line}`)
    .join('\n');
}

/**
 * Questions about code: each is answered by Codex in the background and kept with the review,
 * apart from comments, so nothing of it reaches GitHub or the fixes by itself.
 */
export class CodeQuestions {
  private jobs = new Map<string, AbortController>();
  constructor(
    private store: CodeQuestionStore,
    private options: { ask?: Asker; prompts?: () => PromptOverrides } = {},
  ) {}
  list(sessionId: string) {
    return this.store
      .codeQuestions(sessionId)
      .map((question) => {
        // Answers in progress do not survive a restart of the app.
        if (question.state !== 'running' || this.jobs.has(question.id)) return question;
        const failed = {
          ...question,
          state: 'failed' as const,
          error: t('The answer was interrupted. Ask again.'),
        };
        this.store.saveCodeQuestion(failed);
        return failed;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  /**
   * The snapshot is the code version on screen: of the current review, of an older review or of a
   * comparison with one, so the caller resolves it.
   */
  async ask(
    session: ReviewSession,
    snapshot: Snapshot | undefined,
    input: { evidence: Evidence; question: string },
  ): Promise<CodeQuestion> {
    if (!snapshot || snapshot.repoId !== input.evidence.repoId)
      throw new AppError(t('The code version of this question was not found.'), 404);
    const directory = input.evidence.side === 'head' ? snapshot.headDir : snapshot.baseDir;
    const code = await selectedCode(directory, input.evidence);
    const question: CodeQuestion = {
      id: randomUUID(),
      sessionId: session.id,
      snapshotId: snapshot.id,
      evidence: input.evidence,
      question: input.question,
      state: 'running',
      createdAt: new Date().toISOString(),
    };
    this.store.saveCodeQuestion(question);
    const prompt = renderPrompt(
      'codeQuestion',
      {
        path: input.evidence.path,
        lines:
          input.evidence.startLine === input.evidence.endLine
            ? String(input.evidence.startLine)
            : `${input.evidence.startLine}-${input.evidence.endLine}`,
        side: input.evidence.side === 'head' ? 'after the change' : 'before the change',
        code,
        patch: filePatch(snapshot, input.evidence),
        question: input.question,
      },
      this.options.prompts?.() ?? {},
    );
    const controller = new AbortController();
    this.jobs.set(question.id, controller);
    void (this.options.ask ?? askCodex)(prompt, directory, controller.signal)
      .then(
        (answer) => ({ ...question, state: 'answered' as const, answer }),
        (error: unknown) => ({
          ...question,
          state: 'failed' as const,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      .then((done) => {
        this.jobs.delete(question.id);
        // A question deleted while Codex was answering stays deleted.
        if (controller.signal.aborted) return;
        this.store.saveCodeQuestion({ ...done, answeredAt: new Date().toISOString() });
      });
    return question;
  }
  delete(sessionId: string, id: string) {
    const question = this.store.codeQuestions(sessionId).find((item) => item.id === id);
    if (!question) throw new AppError(t('Question not found.'), 404);
    this.jobs.get(id)?.abort();
    this.jobs.delete(id);
    this.store.deleteCodeQuestion(id);
  }
}

function filePatch(snapshot: Snapshot, evidence: Evidence) {
  const file = snapshot.files.find((item) =>
    evidence.side === 'head'
      ? item.path === evidence.path
      : (item.oldPath ?? item.path) === evidence.path,
  );
  const patch = file?.patch ?? '';
  if (!patch) return '(unchanged in this pull request)';
  return patch.length > MAX_PATCH ? `${patch.slice(0, MAX_PATCH)}\n…` : patch;
}
