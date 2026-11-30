import type {
  ChangedFile,
  Contract,
  Evidence,
  IndexedMethod,
  ReviewTest,
  Scenario,
  Snapshot,
  SourceIndex,
} from './model';
import type { ContractOperation } from './contract-operations';
import { directlyChanged, testPath } from './analysis-scope';
import { sequenceMethod } from './sequence-method';
import type { SourceDiffRow } from './source-diff';
import { methodDefinitions } from './code-navigation';

export interface ScenarioCodeEntry {
  id: string;
  label: string;
  evidence: Evidence;
  ranges: Evidence[];
  strictRanges?: boolean;
}
const sameFile = (a: Evidence, b: Evidence) =>
  a.repoId === b.repoId && a.path === b.path && a.side === b.side;
const inside = (ref: Evidence, range: Evidence) =>
  sameFile(ref, range) && ref.startLine >= range.startLine && ref.endLine <= range.endLine;
const methodLabel = (method: IndexedMethod) =>
  `${method.owner?.split('.').pop() ?? method.evidence.path.split('/').pop()}.${method.name}()`;

/** Only source changes explicitly belonging to the scenario, in call order, once per method. */
export function scenarioCodeEntries(
  scenario: Scenario,
  snapshots: Snapshot[],
  indexes: SourceIndex[],
): ScenarioCodeEntry[] {
  const methods = indexes.flatMap((index) => index.methods);
  const entries: ScenarioCodeEntry[] = [];
  const seen = new Set<string>();
  const addOne = (method: IndexedMethod) => {
    const snapshot = snapshots.find((item) => item.repoId === method.evidence.repoId);
    if (!snapshot) return;
    const file = snapshot.files.find(
      (item) =>
        (method.evidence.side === 'head' ? item.path : (item.oldPath ?? item.path)) ===
        method.evidence.path,
    );
    if (!file) return;
    const pairs = methods.filter(
      (candidate) =>
        candidate.evidence.repoId === method.evidence.repoId &&
        candidate.evidence.side !== method.evidence.side &&
        candidate.name === method.name &&
        candidate.evidence.path ===
          (method.evidence.side === 'head' ? (file.oldPath ?? file.path) : file.path),
    );
    const counterpart = pairs.length === 1 ? pairs[0] : undefined;
    const ranges = [method.evidence, ...(counterpart ? [counterpart.evidence] : [])];
    // A surviving method is reviewed on head; removed methods retain their base evidence.
    if (method.evidence.side === 'base' && counterpart) method = counterpart;
    if (!directlyChanged(method, snapshots)) return;
    const key = JSON.stringify(method.evidence);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({
      id: key,
      label: methodLabel(method),
      evidence: method.evidence,
      ranges,
    });
  };
  const add = (method: IndexedMethod) => {
    addOne(method);
    const type = indexes
      .filter(
        (index) => index.repoId === method.evidence.repoId && index.side === method.evidence.side,
      )
      .flatMap((index) => index.types ?? [])
      .find((type) => type.qualifiedName === method.owner);
    if (type?.kind === 'interface') {
      for (const implementation of methodDefinitions(method, indexes)) addOne(implementation);
    }
  };
  const references = (refs: Evidence[]) => {
    for (const ref of refs) {
      const owners = methods.filter((method) => inside(ref, method.evidence));
      if (owners.length) {
        owners.forEach(add);
        continue;
      }
      // JVM file-wide evidence must not pull unrelated changed methods into the scenario.
      if (
        /\.(java|kt)$/.test(ref.path) &&
        methods.some(
          (method) =>
            sameFile(method.evidence, ref) &&
            ref.startLine <= method.evidence.endLine &&
            ref.endLine >= method.evidence.startLine,
        )
      )
        continue;
      if (
        !directlyChanged(
          { name: '', signature: '', calls: [], annotations: [], evidence: ref },
          snapshots,
        )
      )
        continue;
      const key = JSON.stringify(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ id: key, label: ref.path.split('/').pop()!, evidence: ref, ranges: [ref] });
    }
  };
  for (const step of scenario.steps) {
    if (step.kind === 'return') continue;
    references(step.evidence);
    const resolved = sequenceMethod(step, indexes, snapshots).evidence;
    if (resolved) {
      const method = methods.find(
        (method) =>
          sameFile(method.evidence, resolved) && method.evidence.startLine === resolved.startLine,
      );
      if (method) add(method);
    }
  }
  references(scenario.evidence);
  return entries;
}

/** The test's own methods, each whole, in the order the analysis names them. */
export function testCodeEntries(test: ReviewTest, indexes: SourceIndex[]): ScenarioCodeEntry[] {
  const methods = indexes.flatMap((index) => index.methods);
  const entries = new Map<string, ScenarioCodeEntry>();
  for (const ref of test.evidence) {
    // The innermost method holding the reference: a test, not the class around a nested one.
    const owner = methods
      .filter((method) => inside(ref, method.evidence))
      .sort(
        (a, b) =>
          a.evidence.endLine - a.evidence.startLine - (b.evidence.endLine - b.evidence.startLine),
      )[0];
    const evidence = owner?.evidence ?? ref;
    const id = JSON.stringify(evidence);
    if (!entries.has(id))
      entries.set(id, {
        id,
        label: owner ? methodLabel(owner) : ref.path.split('/').pop()!,
        evidence,
        ranges: [evidence],
      });
  }
  return [...entries.values()];
}

/** Preserve full-file line numbers and opposite-side deletions inside the selected method. */
export function scopedSourceRows(rows: SourceDiffRow[], ranges?: Evidence[], strict = false) {
  if (!ranges) return rows;
  if (strict)
    return rows.filter((row) => {
      const evidence =
        row.historical && row.kind === 'deletion'
          ? { ...row.evidence, side: 'base' as const }
          : row.evidence;
      return ranges.some((range) => inside(evidence, range));
    });
  const native = rows.find((item) => item.native)?.evidence;
  let anchor = rows.filter((row) => row.native).at(-1)?.evidence.startLine ?? 1;
  return rows
    .map((row) => ({ row, anchor: 0 }))
    .reverse()
    .map((entry) => {
      if (entry.row.native) anchor = entry.row.evidence.startLine;
      return { ...entry, anchor };
    })
    .reverse()
    .filter(({ row, anchor }) => {
      if (ranges.some((range) => inside(row.evidence, range))) return true;
      if (row.native || ranges.some((range) => sameFile(range, row.evidence))) return false;
      return (
        !!native &&
        ranges.some(
          (range) =>
            sameFile(range, native) && anchor >= range.startLine && anchor <= range.endLine,
        )
      );
    })
    .map(({ row }) => row);
}

/** Lines shown around each changed line of a file that has no methods. */
const FILE_CONTEXT = 3;
/** A changed document or configuration file, with the same diff context in every code view. */
export function changedFileCodeEntry(repoId: string, file: ChangedFile): ScenarioCodeEntry {
  const around = (side: Evidence['side'], path: string, lines: number[]) =>
    lines.map((line): Evidence => ({
      repoId,
      side,
      path,
      startLine: Math.max(1, line - FILE_CONTEXT),
      endLine: line + FILE_CONTEXT,
    }));
  const removed = file.status[0]?.toUpperCase() === 'D';
  const path = removed ? (file.oldPath ?? file.path) : file.path;
  const evidence: Evidence = {
    repoId,
    side: removed ? 'base' : 'head',
    path,
    startLine: 1,
    endLine: 1,
  };
  return {
    id: JSON.stringify(evidence),
    label: path.split('/').pop()!,
    evidence,
    ranges: [
      ...around('head', file.path, removed ? [] : file.addedLines),
      ...around('base', file.oldPath ?? file.path, file.removedLines),
    ],
  };
}

/** The selected operation's declaration and schema fragments in this contract file. */
export function contractCodeEntry(
  contract: Contract,
  file: ChangedFile | undefined,
  operation?: ContractOperation,
): ScenarioCodeEntry | undefined {
  const ranges = (['after', 'before'] as const).flatMap((version): Evidence[] =>
    (operation?.ranges[version][contract.path] ?? []).map((range) => ({
      ...range,
      repoId: contract.repoId,
      side: version === 'after' ? 'head' : 'base',
      path: version === 'before' ? (file?.oldPath ?? contract.path) : contract.path,
    })),
  );
  if (operation && ranges.length)
    return {
      id: `${contract.id}:${operation.key}`,
      label: contract.path.split('/').at(-1) ?? contract.path,
      evidence: { ...ranges[0], endLine: ranges[0].startLine },
      ranges,
      strictRanges: true,
    };
  if (file) return changedFileCodeEntry(contract.repoId, file);
  const evidence = contract.evidence[0];
  if (evidence) return { id: contract.id, label: contract.title, evidence, ranges: [] };
}

/**
 * The code of every change of the review: each changed production method once, in file order,
 * and the changed lines of files without methods (migrations, configuration) with a little
 * context; the rest of a file stays folded. Tests stay on their own page.
 */
export function changeCodeEntries(
  snapshots: Snapshot[],
  indexes: SourceIndex[],
): ScenarioCodeEntry[] {
  const methods = indexes
    .flatMap((index) => index.methods)
    .filter((method) => !testPath(method.evidence.path) && directlyChanged(method, snapshots))
    .sort(
      (a, b) =>
        a.evidence.path.localeCompare(b.evidence.path) ||
        a.evidence.startLine - b.evidence.startLine,
    );
  const code = scenarioCodeEntries(
    { steps: [], evidence: methods.map((method) => method.evidence) } as unknown as Scenario,
    snapshots,
    indexes,
  );
  const files = snapshots.flatMap((snapshot) =>
    snapshot.files
      .filter((file) => !testPath(file.path) && !/\.(java|kt)$/.test(file.path))
      .map((file) => changedFileCodeEntry(snapshot.repoId, file))
      .filter((entry) => entry.ranges.length > 0),
  );
  return [...code, ...files].sort((a, b) => a.evidence.path.localeCompare(b.evidence.path));
}
