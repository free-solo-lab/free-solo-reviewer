import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeQuestion } from '../shared/code-questions';
import { t } from '../shared/i18n';
import { CodeQuestionCard, CodeQuestionMark } from '../web/workspace/CodeQuestionCard';
import { TooltipProvider } from '../web/ui/Tooltip';

const question = {
  id: 'q1',
  question: 'What is UNLOGGED?',
  state: 'answered',
  answer: 'Not in the WAL.',
  evidence: { repoId: 'r', side: 'head', path: 'V17.sql', startLine: 16, endLine: 16 },
} as CodeQuestion;

const markup = (node: React.ReactElement) =>
  renderToStaticMarkup(React.createElement(TooltipProvider, { children: node }));
const values = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
});
/** A fresh module reads the storage again, as after a restart. */
async function open() {
  vi.resetModules();
  const { setQuestionCollapsed, useCollapsedQuestions } =
    await import('../web/collapsed-questions');
  const { createElement } = await import('react');
  const { renderToStaticMarkup: render } = await import('react-dom/server');
  const Probe = () => createElement('i', null, [...useCollapsedQuestions()].join());
  return { set: setQuestionCollapsed, ids: () => render(createElement(Probe)).slice(3, -4) };
}

describe('collapsed questions to Codex', () => {
  beforeEach(() => values.clear());

  it('remembers collapsed questions after a restart and forgets opened ones', async () => {
    const first = await open();
    first.set('q1', true);
    first.set('q2', true);
    first.set('q1', false);
    expect(first.ids()).toBe('q2');
    const second = await open();
    expect(second.ids()).toBe('q2');
    second.set('q2', false);
    expect(values.size).toBe(0);
  });

  it('starts with every question open when the stored value is damaged', async () => {
    values.set('collapsedQuestions', '{broken');
    expect((await open()).ids()).toBe('');
  });

  it('shows one mark naming the collapsed questions and nothing without them', () => {
    const mark = (questions: CodeQuestion[]) =>
      markup(React.createElement(CodeQuestionMark, { questions, onOpen: () => {} }));
    expect(mark([])).toBe('');
    expect(mark([question])).toContain('What is UNLOGGED?');
    expect(mark([question, { ...question, id: 'q2' }]).match(/<button/g)).toHaveLength(1);
  });

  it('offers to collapse only where the margin can hold the mark', () => {
    const card = (onCollapse?: () => void) =>
      markup(React.createElement(CodeQuestionCard, { question, onCollapse }));
    expect(card(() => {})).toContain(t('Collapse to a mark on the margin'));
    expect(card()).not.toContain(t('Collapse to a mark on the margin'));
  });
});
