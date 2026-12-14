import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Element, ElementContent, Root, RootContent, Text } from 'hast';
import { CodeBlock } from './Code';

/** Front matter of a document (`---` … `---` at the very top): metadata, not part of the page. */
const frontMatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/**
 * A page that keeps the lines of its source: each element knows the lines it came from, so a
 * fragment chosen on the page can be commented as those lines of the file.
 */
export interface MarkdownLines {
  /** Lines of the comment being written; their blocks are marked on the page. */
  selected?: { start: number; end: number };
  /** Cards below a block: for the lines from its first to the one before the next block. */
  notes?: (start: number, end: number) => React.ReactNode;
}

/** Elements a reader sees as one line or row of text; the innermost of them gets the mark. */
const LINE_BLOCKS = new Set([
  'p',
  'li',
  'tr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'pre',
  'hr',
  'blockquote',
]);

/**
 * Writes the source lines into the page as `data-line-start`/`data-line-end`. Text is split at
 * its line breaks, so a paragraph wrapped over several lines still resolves to the exact line.
 * A `data-notes-*` placeholder follows every top-level block for the cards of its lines.
 */
export function rehypeSourceLines(source: string, selected?: MarkdownLines['selected']) {
  const lines = source.split('\n');
  const overlaps = (node: Element) =>
    !!selected &&
    !!node.position &&
    node.position.start.line <= selected.end &&
    node.position.end.line >= selected.start;
  const splitText = (node: Text): ElementContent[] => {
    if (!node.position || !node.value.trim()) return [node];
    const first = node.position.start.line;
    return node.value.split(/(?<=\n)/).map((value, i) => ({
      type: 'element',
      tagName: 'span',
      properties: { dataLineStart: first + i, dataLineEnd: first + i },
      children: [{ type: 'text', value }],
    }));
  };
  const visit = (node: Root | Element, code: boolean): boolean => {
    let marked = false;
    const children: RootContent[] = [];
    const inCode = code || (node.type === 'element' && node.tagName === 'pre');
    for (const child of node.children) {
      if (child.type === 'text' && !inCode) {
        children.push(...splitText(child));
        continue;
      }
      if (child.type === 'element' && visit(child, inCode)) marked = true;
      children.push(child);
    }
    node.children = children as typeof node.children;
    if (node.type === 'element' && node.position) {
      const start = node.position.start.line;
      node.properties.dataLineStart = start;
      node.properties.dataLineEnd = node.position.end.line;
      // A fenced block starts with its fence; the code itself begins on the next line.
      if (node.tagName === 'pre')
        node.properties.dataCodeFirst =
          start + (/^\s*(```|~~~)/.test(lines[start - 1] ?? '') ? 1 : 0);
      if (!marked && LINE_BLOCKS.has(node.tagName) && overlaps(node)) {
        const classes = node.properties.className;
        node.properties.className = [
          ...(Array.isArray(classes) ? classes.map(String) : classes ? [String(classes)] : []),
          'markdown-selected',
        ];
        marked = true;
      }
    }
    return marked;
  };
  const note = (start: number, end: number): Element => ({
    type: 'element',
    tagName: 'div',
    properties: { dataNotesStart: start, dataNotesEnd: end },
    children: [],
  });
  return () => (tree: Root) => {
    visit(tree, false);
    const blocks = tree.children.filter(
      (child): child is Element => child.type === 'element' && !!child.position,
    );
    const children: RootContent[] = [];
    const first = blocks[0]?.position!.start.line ?? lines.length + 1;
    if (first > 1) children.push(note(1, first - 1));
    for (const child of tree.children) {
      children.push(child);
      const index = blocks.indexOf(child as Element);
      if (index < 0) continue;
      const { start, end } = child.position!;
      const next = blocks[index + 1]?.position!.start.line ?? lines.length + 1;
      children.push(note(start.line, Math.max(end.line, next - 1)));
    }
    tree.children = children;
  };
}

/** The line attributes of an element, kept when a component draws it differently. */
function lineProps(props: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(props).filter(([key]) => key.startsWith('data-') || key === 'className'),
  );
}

/** The address of a picture a document links to, or null when it cannot be shown here. */
export type MarkdownImages = (src: string) => string | null;
const ImagesContext = React.createContext<MarkdownImages | undefined>(undefined);

/** A picture of the document; pictures from other sites stay links, as the page loads none. */
function MarkdownImage({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const resolve = React.useContext(ImagesContext);
  const link = String(src ?? '');
  // Text of the interface (model answers, descriptions) never loads pictures: only its alt text.
  if (!resolve || !link) return <span>{alt ?? ''}</span>;
  const url = /^data:image\//i.test(link) ? link : resolve(link);
  if (url) return <img className="markdown-image" src={url} alt={alt ?? ''} title={title} />;
  if (/^https?:/i.test(link))
    return (
      <a href={link} target="_blank" rel="noreferrer noopener">
        {alt || link}
      </a>
    );
  return <span>{alt ?? ''}</span>;
}

/** The cards of the page's lines, read by its placeholders without redrawing the page's parts. */
const NotesContext = React.createContext<MarkdownLines['notes']>(undefined);

function Notes({ start, end }: { start: number; end: number }) {
  const notes = React.useContext(NotesContext);
  return <>{notes?.(start, end)}</>;
}

/**
 * Components stay the same between renders: new ones would remount their part of the page and
 * drop the reader's text selection with it.
 */
const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ src, alt, title }) => <MarkdownImage src={src} alt={alt} title={title} />,
  div: ({ node: _node, ...props }) => {
    const data = props as Record<string, unknown>;
    if (data['data-notes-start'] === undefined) return <div {...props} />;
    return <Notes start={Number(data['data-notes-start'])} end={Number(data['data-notes-end'])} />;
  },
  table: ({ node: _node, children, ...props }) => (
    <div className="markdown-table">
      <table {...lineProps(props)}>{children}</table>
    </div>
  ),
  pre: ({ node: _node, children, ...props }) => {
    const code = React.isValidElement<{ className?: string; children?: React.ReactNode }>(children)
      ? children.props
      : null;
    const language = /language-([\w-]+)/.exec(code?.className ?? '')?.[1];
    return language ? (
      <div {...lineProps(props)}>
        <CodeBlock text={String(code?.children ?? '').replace(/\n$/, '')} language={language} />
      </div>
    ) : (
      <pre {...lineProps(props)}>{children}</pre>
    );
  },
};
// Descriptions sit inside pages, so their headings stay smaller than the page's own.
const descriptionComponents: Components = {
  ...components,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
};

/**
 * Markdown as text of the interface; `document` shows a whole file as a page instead, with its
 * own heading levels and without its front matter. `lines` keeps the page tied to the lines of
 * the file, for comments on a fragment of it.
 */
export function Markdown({
  children,
  document = false,
  lines,
  images,
}: {
  children: string;
  document?: boolean;
  lines?: MarkdownLines;
  images?: MarkdownImages;
}) {
  // Front matter turns into as many empty lines, so the page keeps the file's line numbers.
  const text = document
    ? children.replace(frontMatter, (meta) => '\n'.repeat(meta.split('\n').length - 1))
    : children;
  return (
    <div className={document ? 'markdown-body markdown-document' : 'markdown-body'}>
      <ImagesContext.Provider value={images}>
        <NotesContext.Provider value={lines?.notes}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={lines ? [rehypeSourceLines(text, lines.selected)] : []}
            skipHtml
            // Pictures keep their relative paths: they are resolved against the document's folder.
            urlTransform={(url, key) =>
              key === 'src' || /^(https?:|mailto:|#)/i.test(url) ? url : ''
            }
            components={document ? components : descriptionComponents}
          >
            {text}
          </ReactMarkdown>
        </NotesContext.Provider>
      </ImagesContext.Provider>
    </div>
  );
}
