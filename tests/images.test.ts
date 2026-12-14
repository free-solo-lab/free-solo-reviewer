import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { imageType, isPictureFile, resolveImagePath } from '../shared/images';
import type { Snapshot } from '../shared/model';
import { readImage } from '../server/repository';
import { Markdown } from '../web/Markdown';
import { pictureVersions } from '../web/image-view';

describe('pictures of the repository', () => {
  it('resolves the pictures a document links to', () => {
    const doc = 'docs/arch/rfc/ai/001-overview.md';
    expect(resolveImagePath(doc, 'assets/flow.png')).toBe('docs/arch/rfc/ai/assets/flow.png');
    expect(resolveImagePath(doc, './assets/a%20b.png?raw=1')).toBe(
      'docs/arch/rfc/ai/assets/a b.png',
    );
    expect(resolveImagePath(doc, '../../img/x.svg')).toBe('docs/arch/img/x.svg');
    expect(resolveImagePath(doc, '/images/logo.jpg')).toBe('images/logo.jpg');
    expect(resolveImagePath('README.md', 'shot.webp')).toBe('shot.webp');
    // Other sites, paths out of the repository and files that are not pictures stay unresolved.
    expect(resolveImagePath(doc, 'https://example.com/a.png')).toBeNull();
    expect(resolveImagePath(doc, '//example.com/a.png')).toBeNull();
    expect(resolveImagePath(doc, '../../../../../etc/a.png')).toBeNull();
    expect(resolveImagePath(doc, 'notes.txt')).toBeNull();
  });

  it('opens raster files as pictures and keeps SVG as code', () => {
    expect(isPictureFile('a/b/flow.PNG')).toBe(true);
    expect(isPictureFile('icon.svg')).toBe(false);
    expect(imageType('icon.svg')).toBe('image/svg+xml');
    expect(isPictureFile('Service.java')).toBe(false);
  });

  it('shows a changed picture as it was and as it is', () => {
    const url = (side: string, path: string) => `${side}:${path}`;
    const evidence = { repoId: 'r', side: 'head' as const, path: 'a.png' };
    const file = (status: string, oldPath?: string) => ({
      path: 'a.png',
      oldPath,
      status,
      patch: '',
      addedLines: [],
      removedLines: [],
    });
    expect(pictureVersions(evidence, file('A'), url).map((v) => v.url)).toEqual(['head:a.png']);
    expect(pictureVersions(evidence, file('D'), url).map((v) => v.url)).toEqual(['base:a.png']);
    expect(pictureVersions(evidence, file('R090', 'old.png'), url).map((v) => v.url)).toEqual([
      'base:old.png',
      'head:a.png',
    ]);
    expect(pictureVersions(evidence, undefined, url).map((v) => v.url)).toEqual(['head:a.png']);
  });

  it('draws the pictures of a document and leaves other sites as links', () => {
    const html = renderToStaticMarkup(
      React.createElement(Markdown, {
        document: true,
        children: '![Flow](assets/flow.png)\n\n![Remote](https://example.com/a.png)',
        images: (src: string) => (src.startsWith('assets/') ? `/api/image?path=${src}` : null),
      }),
    );
    expect(html).toContain('<img class="markdown-image" src="/api/image?path=assets/flow.png"');
    expect(html).toContain('<a href="https://example.com/a.png"');
    expect(html).not.toContain('src="https://example.com');
  });
});

describe('reading a picture of a snapshot', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-images-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root })
      .toString()
      .trim();
  git('init', '-q');
  mkdirSync(join(root, 'docs/assets'), { recursive: true });
  const before = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
  const after = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 3, 4, 5]);
  writeFileSync(join(root, 'docs/assets/flow.png'), before);
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'docs/assets/flow.png'), after);
  writeFileSync(join(root, 'docs/notes.txt'), 'text');
  git('add', '.');
  git('commit', '-qm', 'head');
  const head = git('rev-parse', 'HEAD');
  const snapshot = { headSha: head, mergeBase: base } as Snapshot;

  it('reads each side from its commit, bytes intact', async () => {
    const path = 'docs/assets/flow.png';
    expect(Buffer.compare(await readImage(root, snapshot, { side: 'head', path }), after)).toBe(0);
    expect(Buffer.compare(await readImage(root, snapshot, { side: 'base', path }), before)).toBe(0);
  });

  it('refuses other files, missing pictures and paths out of the repository', async () => {
    await expect(
      readImage(root, snapshot, { side: 'head', path: 'docs/notes.txt' }),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      readImage(root, snapshot, { side: 'head', path: 'docs/none.png' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      readImage(root, snapshot, { side: 'head', path: '../outside.png' }),
    ).rejects.toThrow();
  });
});
