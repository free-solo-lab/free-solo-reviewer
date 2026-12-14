import React, { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { Markdown, type MarkdownImages, type MarkdownLines } from './Markdown';
import { t } from '../shared/i18n';

/** How a Markdown file is shown where code is: its text, the text beside the page, or the page. */
export type MarkdownView = 'source' | 'split' | 'preview';
const VIEWS: MarkdownView[] = ['source', 'split', 'preview'];
export const isMarkdownPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

/**
 * Where the file is read. Code under review opens as text, so its changes stay visible; a
 * document, such as an RFC or a report of the trace, opens as a page.
 */
export type MarkdownPlace = 'code' | 'document';
const places: Record<MarkdownPlace, { key: string; initial: MarkdownView }> = {
  code: { key: 'markdownView', initial: 'source' },
  document: { key: 'markdownView.document', initial: 'preview' },
};
function stored(place: MarkdownPlace): MarkdownView {
  try {
    const value = localStorage.getItem(places[place].key);
    if (VIEWS.includes(value as MarkdownView)) return value as MarkdownView;
  } catch {}
  return places[place].initial;
}
const listeners: Record<MarkdownPlace, Set<(view: MarkdownView) => void>> = {
  code: new Set(),
  document: new Set(),
};

/** The view of Markdown files, remembered in this browser and the same in every open viewer. */
export function useMarkdownView(place: MarkdownPlace = 'code') {
  const [view, setView] = useState(() => stored(place));
  useEffect(() => {
    listeners[place].add(setView);
    return () => {
      listeners[place].delete(setView);
    };
  }, [place]);
  const choose = (next: MarkdownView) => {
    try {
      localStorage.setItem(places[place].key, next);
    } catch {}
    for (const listener of listeners[place]) listener(next);
  };
  return [view, choose] as const;
}

export function MarkdownViewSwitch({
  value,
  onChange,
}: {
  value: MarkdownView;
  onChange: (view: MarkdownView) => void;
}) {
  const options: [MarkdownView, IconName, string][] = [
    ['source', 'markdownSource', t('Source text')],
    ['split', 'markdownSplit', t('Source and preview side by side')],
    ['preview', 'markdownPreview', t('Preview')],
  ];
  return (
    <div
      className="view-switch view-switch-icons markdown-view-switch"
      role="radiogroup"
      aria-label={t('Markdown view')}
    >
      {options.map(([id, icon, label]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          aria-label={label}
          title={label}
          className={value === id ? 'active' : undefined}
          onClick={() => onChange(id)}
        >
          <Icon name={icon} size={15} />
        </button>
      ))}
    </div>
  );
}

/** The element of the page a point of the text came from, with the lines it was written on. */
function lineAt(node: Text, offset: number, edge: 'start' | 'end', root: HTMLElement) {
  const owner = node.parentElement?.closest<HTMLElement>('[data-line-start]');
  if (!owner || !root.contains(owner)) return null;
  const start = Number(owner.dataset.lineStart),
    end = Number(owner.dataset.lineEnd);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  const code = Number(owner.dataset.codeFirst);
  if (!Number.isInteger(code)) return edge === 'start' ? start : end;
  // In a code block every line of text is a line of the file, counted from the block's top.
  const before = document.createRange();
  before.setStart(owner, 0);
  before.setEnd(node, offset);
  const line = code + (before.toString().match(/\n/g)?.length ?? 0);
  return Math.min(Math.max(line, start), end);
}

/**
 * The source lines of the text selected on a page drawn with `lines`: from the line of its first
 * selected character to the line of its last. Comment cards on the page do not count.
 */
export function selectedLines(range: Range, root: HTMLElement) {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null;
  const container = range.commonAncestorContainer;
  const texts: Text[] = [];
  if (container.nodeType === Node.TEXT_NODE) texts.push(container as Text);
  else {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (range.intersectsNode(node)) texts.push(node as Text);
  }
  const chosen = texts
    .map((node) => ({
      node,
      from: node === range.startContainer ? range.startOffset : 0,
      to: node === range.endContainer ? range.endOffset : node.data.length,
    }))
    .filter(
      ({ node, from, to }) =>
        node.data.slice(from, to).trim() && !node.parentElement?.closest('[data-notes]'),
    );
  if (!chosen.length) return null;
  const first = chosen[0],
    last = chosen[chosen.length - 1];
  const start = lineAt(first.node, first.from, 'start', root),
    end = lineAt(last.node, last.to, 'end', root);
  if (start === null || end === null) return null;
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

/**
 * Where a quote is in the text of a page, whitespace collapsed as the page shows it: the index of
 * the text and the offset in it where the quote starts and ends. The first match wins.
 */
export function findQuote(texts: string[], quote: string) {
  const wanted = quote.replace(/\s+/g, ' ').trim();
  if (!wanted) return null;
  let flat = '';
  const at: [number, number][] = [];
  texts.forEach((text, index) => {
    for (let offset = 0; offset < text.length; offset++) {
      const space = /\s/.test(text[offset]);
      if (space && (!flat || flat.endsWith(' '))) continue;
      flat += space ? ' ' : text[offset];
      at.push([index, offset]);
    }
  });
  const found = flat.indexOf(wanted);
  if (found < 0) return null;
  const [startIndex, startOffset] = at[found];
  const [endIndex, last] = at[found + wanted.length - 1];
  return { startIndex, startOffset, endIndex, endOffset: last + 1 };
}

/** The text of the page written on the lines, in page order; cards on the page do not count. */
function textsOfLines(body: HTMLElement, start: number, end: number) {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const owner = node.parentElement?.closest<HTMLElement>('[data-line-start]');
    if (!owner || owner.closest('[data-notes]')) continue;
    if (Number(owner.dataset.lineStart) <= end && Number(owner.dataset.lineEnd) >= start)
      texts.push(node as Text);
  }
  return texts;
}

/** The fragment a remark is about: its quote when the page still has it, else its lines. */
function rangeOf(body: HTMLElement, start: number, end: number, quote?: string) {
  const texts = textsOfLines(body, start, end);
  const range = document.createRange();
  const found = quote
    ? findQuote(
        texts.map((text) => text.data),
        quote,
      )
    : null;
  if (found) {
    range.setStart(texts[found.startIndex], found.startOffset);
    range.setEnd(texts[found.endIndex], found.endOffset);
    return range;
  }
  const solid = texts.filter((text) => text.data.trim());
  if (!solid.length) return null;
  range.setStart(solid[0], 0);
  range.setEnd(solid[solid.length - 1], solid[solid.length - 1].data.length);
  return range;
}

/**
 * Marked fragments of every page on screen, painted with the CSS highlights `review-mark`,
 * `review-mark-active` and `review-draft`; the text itself is left as React drew it.
 */
const painted = {
  mark: new Map<string, Range[]>(),
  active: new Map<string, Range[]>(),
  draft: new Map<string, Range[]>(),
};
const highlightNames = { mark: 'review-mark', active: 'review-mark-active', draft: 'review-draft' };
function paint(kind: keyof typeof painted, page: string, ranges: Range[]) {
  if (ranges.length) painted[kind].set(page, ranges);
  else painted[kind].delete(page);
  const registry = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  const Highlight = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !Highlight) return;
  registry.set(highlightNames[kind], new Highlight(...[...painted[kind].values()].flat()));
}

/** A remark on the page: a comment, a discussion or a question, on lines of the file. */
export interface PreviewMark {
  id: string;
  start: number;
  end: number;
  /** The text it was written about, when it was written on the page. */
  quote?: string;
  content: ReactNode;
}

/** Comments on a fragment chosen on the page, tied to the lines of the file it came from. */
export interface PreviewComments extends MarkdownLines {
  /** The fragment of the comment being written. */
  selected?: { start: number; end: number; quote?: string };
  /** Remarks shown as marked text, opened by pointing at it or at the mark on the margin. */
  marks?: PreviewMark[];
  onComment: (start: number, end: number, quote: string) => void;
}

/** Marks on the margin: one per line of text, with the remarks that start there. */
type Marker = { top: number; left: number; ids: string[] };
type Card = { ids: string[]; top: number; left: number; pinned: boolean };

/** The rendered page of a Markdown file, scrolling on its own beside or instead of the code. */
export function MarkdownPreview({
  text,
  comments,
  images,
}: {
  text: string;
  comments?: PreviewComments;
  images?: MarkdownImages;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const page = useId();
  const [offer, setOffer] = useState<{
    start: number;
    end: number;
    quote: string;
    top: number;
    left: number;
  } | null>(null);
  const marks = comments?.marks ?? [];
  const ranges = useRef(new Map<string, Range>());
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [card, setCard] = useState<Card | null>(null);
  const closing = useRef<number | undefined>(undefined);
  const keepCard = () => window.clearTimeout(closing.current);
  const closeCard = () => {
    keepCard();
    closing.current = window.setTimeout(
      () => setCard((current) => (current?.pinned ? current : null)),
      180,
    );
  };
  useEffect(() => {
    if (!comments) return;
    // The button goes away with the selection it was offered for.
    const changed = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) setOffer(null);
    };
    document.addEventListener('selectionchange', changed);
    return () => document.removeEventListener('selectionchange', changed);
  }, [!!comments]);
  // Finds the fragments again after every change of the page and puts the marks beside them.
  const layout = () => {
    const root = ref.current,
      body = root?.querySelector<HTMLElement>('.markdown-body');
    if (!root || !body) return;
    const found = new Map<string, Range>();
    for (const mark of marks) {
      const range = rangeOf(body, mark.start, mark.end, mark.quote);
      if (range) found.set(mark.id, range);
    }
    ranges.current = found;
    paint('mark', page, [...found.values()]);
    const selected = comments?.selected;
    const draft = selected?.quote && rangeOf(body, selected.start, selected.end, selected.quote);
    paint('draft', page, draft ? [draft] : []);
    const box = root.getBoundingClientRect(),
      column = body.getBoundingClientRect();
    const rows = new Map<number, Marker>();
    for (const [id, range] of found) {
      const first = range.getClientRects()[0] ?? range.getBoundingClientRect();
      const top = Math.round(first.top - box.top + root.scrollTop);
      const row = [...rows.keys()].find((at) => Math.abs(at - top) < 12);
      if (row === undefined)
        rows.set(top, {
          top,
          left: Math.min(column.right - box.left + 6, root.clientWidth - 30) + root.scrollLeft,
          ids: [id],
        });
      else rows.get(row)!.ids.push(id);
    }
    const next = [...rows.values()];
    setMarkers((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
  };
  useLayoutEffect(layout);
  useEffect(() => {
    const root = ref.current,
      body = root?.querySelector('.markdown-body');
    if (!root || !body) return;
    const observer = new ResizeObserver(() => layout());
    observer.observe(root);
    observer.observe(body);
    return () => observer.disconnect();
  });
  useEffect(
    () => () => {
      paint('mark', page, []);
      paint('active', page, []);
      paint('draft', page, []);
    },
    [page],
  );
  const shown = card ? card.ids.filter((id) => marks.some((mark) => mark.id === id)) : [];
  useEffect(() => {
    paint(
      'active',
      page,
      shown.flatMap((id) => (ranges.current.get(id) ? [ranges.current.get(id)!] : [])),
    );
  }, [shown.join(), page]);
  const openCard = (ids: string[], anchor: DOMRect, pinned = false) => {
    const root = ref.current;
    if (!root) return;
    keepCard();
    const box = root.getBoundingClientRect();
    setCard((current) =>
      current && current.ids.join() === ids.join() && !pinned
        ? current
        : {
            ids,
            pinned,
            top: anchor.bottom - box.top + root.scrollTop + 6,
            left: Math.max(
              8,
              Math.min(anchor.left - box.left + root.scrollLeft, root.clientWidth - 500),
            ),
          },
    );
  };
  // Pointing at marked text opens its remarks, as in a reader.
  const point = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.markdown-mark-card, .markdown-mark, [data-notes]')) return;
    const hits: string[] = [];
    let anchor: DOMRect | undefined;
    for (const [id, range] of ranges.current)
      for (const rect of range.getClientRects())
        if (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        ) {
          hits.push(id);
          anchor ??= rect;
          break;
        }
    // Under the pointer the most exact remarks win: a quoted phrase over a whole paragraph.
    const size = (id: string) => ranges.current.get(id)!.toString().length;
    const narrowest = Math.min(...hits.map(size));
    const exact = hits.filter((id) => size(id) === narrowest);
    if (exact.length && anchor) openCard(exact, anchor);
    else if (card && !card.pinned) closeCard();
  };
  const offerComment = (event: React.SyntheticEvent) => {
    const root = ref.current;
    if (!comments || !root) return;
    if (
      (event.target as HTMLElement).closest(
        '[data-notes], .markdown-comment-button, .markdown-mark-card, .markdown-mark',
      )
    )
      return;
    const selection = window.getSelection();
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    const lines = range && selectedLines(range, root);
    if (!range || !lines) return setOffer(null);
    const rects = range.getClientRects();
    const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    setOffer({
      ...lines,
      quote: range.toString().replace(/\s+/g, ' ').trim().slice(0, 1000),
      top: rect.bottom - box.top + root.scrollTop + 6,
      left: Math.max(
        8,
        Math.min(rect.right - box.left + root.scrollLeft - 60, root.clientWidth - 160),
      ),
    });
  };
  // The page marks the lines of a comment only when its exact fragment is not known.
  const lines = comments && {
    ...comments,
    selected: comments.selected?.quote ? undefined : comments.selected,
  };
  return (
    <div
      className={`markdown-preview${marks.length ? ' markdown-preview-marked' : ''}`}
      aria-label={t('Preview')}
      ref={ref}
      onMouseUp={offerComment}
      onMouseMove={marks.length ? point : undefined}
      onMouseLeave={() => card && !card.pinned && closeCard()}
      onMouseDown={(event) => {
        if (
          card?.pinned &&
          !(event.target as HTMLElement).closest('.markdown-mark-card, .markdown-mark')
        )
          setCard(null);
      }}
      onKeyUp={(event) => event.shiftKey && offerComment(event)}
      onKeyDown={(event) => event.key === 'Escape' && card && setCard(null)}
    >
      <Markdown document lines={lines} images={images}>
        {text}
      </Markdown>
      {markers.map((marker) => (
        <button
          key={`${marker.top}:${marker.ids.join()}`}
          type="button"
          className={`markdown-mark${shown.some((id) => marker.ids.includes(id)) ? ' active' : ''}`}
          style={{ top: marker.top, left: marker.left }}
          aria-label={t('Remarks: {0}', marker.ids.length)}
          title={t('Remarks: {0}', marker.ids.length)}
          onMouseEnter={(event) =>
            openCard(marker.ids, event.currentTarget.getBoundingClientRect())
          }
          onMouseLeave={() => card && !card.pinned && closeCard()}
          onClick={(event) =>
            card?.pinned && card.ids.join() === marker.ids.join()
              ? setCard(null)
              : openCard(marker.ids, event.currentTarget.getBoundingClientRect(), true)
          }
        >
          <Icon name="message" size={12} />
          {marker.ids.length > 1 && <span>{marker.ids.length}</span>}
        </button>
      ))}
      {card && shown.length > 0 && (
        <div
          className="markdown-mark-card"
          role="dialog"
          aria-label={t('Remarks: {0}', shown.length)}
          style={{ top: card.top, left: card.left }}
          onMouseEnter={keepCard}
          onMouseLeave={() => !card.pinned && closeCard()}
        >
          {shown.map((id) => (
            <React.Fragment key={id}>
              {marks.find((mark) => mark.id === id)?.content}
            </React.Fragment>
          ))}
        </div>
      )}
      {comments && offer && (
        <button
          type="button"
          className="markdown-comment-button"
          style={{ top: offer.top, left: offer.left }}
          title={
            offer.start === offer.end
              ? t('Line {0}', offer.start)
              : t('Lines {0}–{1}', offer.start, offer.end)
          }
          // Pressing the button would otherwise drop the selection before the click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            comments.onComment(offer.start, offer.end, offer.quote);
            window.getSelection()?.removeAllRanges();
            setOffer(null);
          }}
        >
          <Icon name="message" size={14} />
          {t('Comment')}
        </button>
      )}
    </div>
  );
}

/** Code and its page side by side in split view; otherwise the code alone, as it was. */
export function MarkdownSplit({
  split,
  preview,
  children,
}: {
  split: boolean;
  preview: ReactNode;
  children: ReactNode;
}) {
  if (!split) return <>{children}</>;
  return (
    <div className="markdown-split">
      {children}
      {preview}
    </div>
  );
}
