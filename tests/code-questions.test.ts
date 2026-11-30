import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodeQuestions, type CodeQuestionStore } from '../server/code-questions';
import type { CodeQuestion } from '../shared/code-questions';
import { questionsAtLine } from '../shared/code-questions';
import type { ReviewSession } from '../shared/model';

function memoryStore(): CodeQuestionStore & { items: Map<string, CodeQuestion> } {
  const items = new Map<string, CodeQuestion>();
  return {
    items,
    codeQuestions: (sessionId) => [...items.values()].filter((q) => q.sessionId === sessionId),
    saveCodeQuestion: (question) => void items.set(question.id, question),
    deleteCodeQuestion: (id) => void items.delete(id),
  };
}
async function session() {
  const head = await mkdtemp(join(tmpdir(), 'review-question-test-'));
  await mkdir(join(head, 'src'));
  await writeFile(
    join(head, 'src/Order.kt'),
    'class Order {\n  fun pay() {\n    charge()\n  }\n}\n',
  );
  return {
    id: 's1',
    snapshots: [
      {
        id: 'snap',
        repoId: 'repo',
        headDir: head,
        baseDir: head,
        files: [
          {
            path: 'src/Order.kt',
            status: 'M',
            patch: '@@ -1 +1 @@\n+charge()',
            addedLines: [3],
            removedLines: [],
          },
        ],
      },
    ],
  } as unknown as ReviewSession;
}
const evidence = {
  repoId: 'repo',
  side: 'head' as const,
  path: 'src/Order.kt',
  startLine: 2,
  endLine: 4,
};

describe('questions about code', () => {
  it('asks Codex about the selected lines and keeps the answer for the reviewer', async () => {
    const store = memoryStore();
    const ask = vi.fn(async (prompt: string) => `Ответ на: ${prompt.includes('    charge()')}`);
    const questions = new CodeQuestions(store, { ask });
    const current = await session();
    const asked = await questions.ask(current, current.snapshots[0], {
      evidence,
      question: 'Зачем здесь charge?',
    });
    expect(asked.state).toBe('running');
    await vi.waitFor(() => expect(questions.list('s1')[0].state).toBe('answered'));
    const prompt = ask.mock.calls[0][0];
    expect(prompt).toContain('src/Order.kt, lines 2-4, after the change');
    expect(prompt).toContain('3      charge()');
    expect(prompt).toContain('+charge()');
    expect(prompt).toContain('Question: Зачем здесь charge?');
    expect(questions.list('s1')[0].answer).toBe('Ответ на: true');
    expect(
      questionsAtLine(questions.list('s1'), { ...evidence, startLine: 4, endLine: 4 }),
    ).toHaveLength(1);
  });

  it('reports a failed answer, forgets a deleted question and fails one left by a restart', async () => {
    const store = memoryStore();
    const failing = new CodeQuestions(store, {
      ask: async () => {
        throw new Error('Codex is not connected');
      },
    });
    const current = await session();
    const asked = await failing.ask(current, current.snapshots[0], {
      evidence,
      question: 'Что это?',
    });
    await vi.waitFor(() =>
      expect(failing.list('s1')[0]).toMatchObject({
        state: 'failed',
        error: 'Codex is not connected',
      }),
    );
    failing.delete('s1', asked.id);
    expect(failing.list('s1')).toEqual([]);

    store.saveCodeQuestion({ ...asked, id: 'left', state: 'running' });
    expect(new CodeQuestions(store).list('s1')[0]).toMatchObject({ id: 'left', state: 'failed' });
  });

  it('answers about a code version apart from the current review, such as a comparison', async () => {
    const store = memoryStore();
    const questions = new CodeQuestions(store, { ask: async () => 'ok' });
    const current = await session();
    const compared = { ...current.snapshots[0], id: 'comparison' };
    const asked = await questions.ask(current, compared, { evidence, question: '?' });
    expect(asked.snapshotId).toBe('comparison');
    await vi.waitFor(() => expect(questions.list('s1')[0].state).toBe('answered'));
  });

  it('refuses a question about another code version or a path outside the checkout', async () => {
    const questions = new CodeQuestions(memoryStore(), { ask: async () => '' });
    const current = await session();
    await expect(questions.ask(current, undefined, { evidence, question: '?' })).rejects.toThrow();
    await expect(
      questions.ask(
        current,
        { ...current.snapshots[0], repoId: 'other' },
        { evidence, question: '?' },
      ),
    ).rejects.toThrow();
    await expect(
      questions.ask(current, current.snapshots[0], {
        evidence: { ...evidence, path: '../../etc/passwd' },
        question: '?',
      }),
    ).rejects.toThrow();
  });
});
