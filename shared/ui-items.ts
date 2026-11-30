import type { ChangeCard, Finding, Snapshot } from './model.js';
import { isUiPath } from './change-units.js';

/** One changed piece of the user interface: a component with its template, styles and code. */
export interface UiItem {
  id: string;
  repoId: string;
  /** The component's name: its file name without the last extension, e.g. `overview.component`. */
  title: string;
  /** The folder it lives in, shortened to its last parts. */
  folder: string;
  /** Its changed files as the review shows them: the new path, or the old one of a deleted file. */
  paths: string[];
  /** What the user sees change, written by the analysis per component or file. */
  cards: ChangeCard[];
  findings: Finding[];
  /** The most severe level of its cards and remarks. */
  risk: 'high' | 'check' | 'none';
}

const FOLDER_PARTS = 3;
const findingRank = { high: 0, medium: 1, low: 2, info: 3 } as const;
const riskRank = { high: 0, check: 1, none: 2 } as const;

/** Files of one component share a folder and a name, whatever their extensions are. */
function componentKey(path: string) {
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  return {
    folder: path.slice(0, Math.max(0, slash)),
    title: dot > 0 ? name.slice(0, dot) : name,
  };
}

/**
 * The changed user interface of a review, one item per component, with what the analysis says the
 * user sees and the remarks about it. The riskiest items come first.
 */
export function uiItems(
  snapshots: Snapshot[],
  cards: ChangeCard[] = [],
  findings: Finding[] = [],
): UiItem[] {
  const items = new Map<string, UiItem>();
  for (const snapshot of snapshots)
    for (const file of snapshot.files) {
      const removed = file.status[0]?.toUpperCase() === 'D';
      const path = removed ? (file.oldPath ?? file.path) : file.path;
      if (!isUiPath(path)) continue;
      const { folder, title } = componentKey(path);
      const id = `${snapshot.repoId}:${folder}/${title}`;
      const item = items.get(id) ?? {
        id,
        repoId: snapshot.repoId,
        title,
        folder: folder.split('/').slice(-FOLDER_PARTS).join('/'),
        paths: [],
        cards: [],
        findings: [],
        risk: 'none' as const,
      };
      item.paths.push(path);
      // Cards and remarks may point at either version of a renamed file.
      const own = (ref: { repoId: string; path: string }) =>
        ref.repoId === snapshot.repoId && (ref.path === file.path || ref.path === file.oldPath);
      item.cards.push(...cards.filter((card) => card.ui && own(card.evidence)));
      item.findings.push(
        ...findings.filter(
          (finding) => !item.findings.includes(finding) && finding.evidence.some(own),
        ),
      );
      items.set(id, item);
    }
  for (const item of items.values()) {
    item.cards.sort((a, b) => riskRank[a.risk] - riskRank[b.risk]);
    item.findings.sort((a, b) => findingRank[a.severity] - findingRank[b.severity]);
    const remark = item.findings[0]?.severity;
    item.risk =
      remark === 'high' || item.cards.some((card) => card.risk === 'high')
        ? 'high'
        : remark === 'medium' || item.cards.some((card) => card.risk === 'check')
          ? 'check'
          : 'none';
  }
  return [...items.values()].sort(
    (a, b) =>
      riskRank[a.risk] - riskRank[b.risk] ||
      Number(!a.cards.length) - Number(!b.cards.length) ||
      `${a.folder}/${a.title}`.localeCompare(`${b.folder}/${b.title}`),
  );
}
