import type { Evidence } from './model.js';

/**
 * A question to Codex about a fragment of code: an explanation for the reviewer only. It is
 * never sent to GitHub and never becomes a task for fixes unless the reviewer turns it into one.
 */
export interface CodeQuestion {
  id: string;
  sessionId: string;
  snapshotId: string;
  evidence: Evidence;
  question: string;
  state: 'running' | 'answered' | 'failed';
  answer?: string;
  error?: string;
  createdAt: string;
  answeredAt?: string;
}

/** Questions whose fragment ends on this line, shown under it like comments. */
export const questionsAtLine = (questions: CodeQuestion[], line: Evidence) =>
  questions.filter(
    ({ evidence }) =>
      evidence.repoId === line.repoId &&
      evidence.side === line.side &&
      evidence.path === line.path &&
      evidence.endLine === line.startLine,
  );
