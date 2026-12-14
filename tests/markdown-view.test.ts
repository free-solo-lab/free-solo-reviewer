import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { Evidence } from '../shared/model';
import { SourceCode } from '../web/components';
import { Markdown } from '../web/Markdown';
import { findQuote, isMarkdownPath } from '../web/markdown-view';

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else delete (globalThis as { localStorage?: Storage }).localStorage;
});
/** The view the user chose earlier in this browser. */
function remember(values: Record<string, string>) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => values[key] ?? null, setItem() {} },
  });
}
const text = '---\nsidebar_position: 3\n---\n\n# Payouts RFC\n\n## Motivation\n\nWhy we do it.\n';
const render = (path: string) => {
  const evidence: Evidence = { repoId: 'repo', side: 'head', path, startLine: 1, endLine: 1 };
  return renderToStaticMarkup(React.createElement(SourceCode, { text, evidence, onSelect() {} }));
};

describe('Markdown where code is shown', () => {
  it('recognizes Markdown files', () => {
    expect(['README.md', 'docs/rfc.MD', 'a.markdown', 'page.mdx'].every(isMarkdownPath)).toBe(true);
    expect(['Service.java', 'md', 'notes.txt'].some(isMarkdownPath)).toBe(false);
  });

  it('opens code under review as text, with the switch to the page', () => {
    const html = render('docs/rfc.md');
    expect(html).toContain('markdown-view-switch');
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="Исходный текст"/);
    expect(html).toContain('source-code');
    expect(html).not.toContain('markdown-preview');
  });

  it('shows the page alone or beside the text, as chosen', () => {
    remember({ markdownView: 'preview' });
    const preview = render('docs/rfc.md');
    expect(preview).toContain('markdown-preview');
    expect(preview).toMatch(/<h1 data-line-start="5" data-line-end="5">/);
    expect(preview).not.toContain('class="source-code');
    remember({ markdownView: 'split' });
    const split = render('docs/rfc.md');
    expect(split).toContain('markdown-split');
    expect(split).toContain('class="source-code');
    expect(split).toMatch(/<h2 data-line-start="7"[^>]*>.*Motivation/);
  });

  it('keeps every other file as code', () => {
    remember({ markdownView: 'preview' });
    const html = render('Service.java');
    expect(html).not.toContain('markdown-view-switch');
    expect(html).toContain('class="source-code');
  });

  it('renders a document with its own headings and without front matter', () => {
    const html = renderToStaticMarkup(
      React.createElement(Markdown, { document: true, children: text }),
    );
    expect(html).toContain('markdown-document');
    expect(html).toContain('<h1>Payouts RFC</h1>');
    expect(html).not.toContain('sidebar_position');
    // Descriptions inside pages keep their smaller headings.
    expect(renderToStaticMarkup(React.createElement(Markdown, { children: '# Title' }))).toContain(
      '<h3>Title</h3>',
    );
  });

  describe('comments on a fragment of the page', () => {
    const page = [
      '---', // 1
      'title: RFC', // 2
      '---', // 3
      '', // 4
      '# Adjustments', // 5
      '', // 6
      'First line of a paragraph', // 7
      'wrapped onto a second line.', // 8
      '', // 9
      '| Scenario | Files |', // 10
      '| --- | --- |', // 11
      '| cash_flow | yes |', // 12
      '| status_change | yes |', // 13
      '', // 14
      '```sql', // 15
      'select 1;', // 16
      'select 2;', // 17
      '```', // 18
    ].join('\n');
    const draw = (selected?: { start: number; end: number }) =>
      renderToStaticMarkup(
        React.createElement(Markdown, {
          document: true,
          children: page,
          lines: { selected, notes: (start, end) => `[notes ${start}-${end}]` },
        }),
      );

    it('keeps the lines of the file on the page, front matter included', () => {
      const html = draw();
      expect(html).toMatch(/<h1 data-line-start="5" data-line-end="5">/);
      expect(html).toContain(
        '<span data-line-start="7" data-line-end="7">First line of a paragraph',
      );
      expect(html).toContain('<span data-line-start="8" data-line-end="8">wrapped onto a second');
      expect(html).toMatch(/<tr data-line-start="12" data-line-end="12">/);
      expect(html).toMatch(/<tr data-line-start="13" data-line-end="13">/);
      // The code of a fenced block starts on the line after its fence.
      expect(html).toMatch(/data-line-start="15" data-line-end="18" data-code-first="16"/);
      expect(html).not.toContain('title: RFC');
    });

    it('places the cards of each block under it, for every line up to the next block', () => {
      const notes = [...draw().matchAll(/\[notes (\d+)-(\d+)\]/g)].map((m) => `${m[1]}-${m[2]}`);
      expect(notes).toEqual(['1-4', '5-6', '7-9', '10-14', '15-18']);
    });

    it('marks the innermost blocks of the lines being commented', () => {
      const marked = (html: string, tag: string, line: number) =>
        new RegExp(`<${tag} [^>]*data-line-start="${line}"[^>]*markdown-selected`).test(html);
      const html = draw({ start: 12, end: 12 });
      expect(marked(html, 'tr', 12)).toBe(true);
      expect(marked(html, 'tr', 13)).toBe(false);
      expect(marked(html, 'table', 10)).toBe(false);
      expect(marked(draw({ start: 8, end: 8 }), 'p', 7)).toBe(true);
    });

    it('leaves descriptions without line marks', () => {
      const html = renderToStaticMarkup(React.createElement(Markdown, { children: page }));
      expect(html).not.toContain('data-line-start');
    });
  });

  it('finds the fragment a comment was written about in the text of the page', () => {
    // The page splits text at markup and collapses its line breaks and spaces.
    const texts = ['Pool of ', 'slots', ' can grow\nin two  ways: more ', 'slots', ' per host.'];
    expect(findQuote(texts, 'can grow in two ways')).toEqual({
      startIndex: 2,
      startOffset: 1,
      endIndex: 2,
      endOffset: 22,
    });
    expect(findQuote(texts, 'of slots can')).toEqual({
      startIndex: 0,
      startOffset: 5,
      endIndex: 2,
      endOffset: 4,
    });
    expect(findQuote(texts, '  slots  ')).toMatchObject({ startIndex: 1, endIndex: 1 });
    expect(findQuote(texts, 'not on the page')).toBeNull();
    expect(findQuote(texts, ' ')).toBeNull();
  });
});
