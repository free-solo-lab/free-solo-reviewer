import type { Evidence, IndexedCall, IndexedMethod, Scenario, SourceIndex } from './model.js';
import { methodOverrides } from './code-navigation.js';
import { overlaps } from './sequence.js';

export interface IndexedCallEdge {
  caller: IndexedMethod;
  callee: IndexedMethod;
  call: IndexedCall;
}
const owner = (method: IndexedMethod) =>
  method.evidence.path
    .split('/')
    .pop()!
    .replace(/\.(java|kt)$/, '')
    .toLowerCase();
const fileClass = (method: IndexedMethod) =>
  method.evidence.path
    .split('/')
    .at(-1)!
    .replace(/\.(java|kt)$/, '');

export const indexedMethodLabel = (method: IndexedMethod) => `${fileClass(method)}.${method.name}`;

export function indexedEventSender(step: Scenario['steps'][number], indexes: SourceIndex[]) {
  const sender = /^([\w$]+\.[\w$]+)(?:\([^)]*\))?\s*(?:→|->)/.exec(step.label)?.[1];
  if (!sender) return;
  const methods = indexes
    .filter((index) => index.repoId === step.from)
    .flatMap((index) => index.methods)
    .filter(
      (method) =>
        indexedMethodLabel(method) === sender &&
        step.evidence.some((ref) => overlaps(ref, method.evidence)),
    );
  return methods.length === 1 ? methods[0] : undefined;
}

/** Follow only a unique chain whose actual invocation sites are cited by this step. */
export function indexedCallChain(
  refs: Evidence[],
  target: IndexedMethod,
  indexes: SourceIndex[],
): IndexedCallEdge[] {
  return inspectIndexedCallChain(refs, target, indexes).edges;
}

export function inspectIndexedCallChain(
  refs: Evidence[],
  target: IndexedMethod,
  indexes: SourceIndex[],
) {
  const scoped = indexes.filter(
    (index) => index.repoId === target.evidence.repoId && index.side === target.evidence.side,
  );
  const methods = scoped.flatMap((index) => index.methods);
  const referenced = methods.filter((method) => refs.some((ref) => overlaps(ref, method.evidence)));
  const interfaceOwners = new Set(
    scoped
      .flatMap((index) => index.types ?? [])
      .filter((type) => type.kind === 'interface')
      .map((type) => type.qualifiedName),
  );
  const ambiguous = new Set<IndexedMethod>();
  const edges = referenced.flatMap((caller) =>
    (caller.callSites ?? [])
      .filter((call) => refs.some((ref) => overlaps(ref, call.evidence)))
      .flatMap((call) => {
        const receiver = call.receiver.replace(/^this\./, '');
        const receiverType = call.receiverType;
        const declarations = methods.filter(
          (callee) =>
            callee.name === call.name &&
            (receiverType
              ? callee.owner === receiverType ||
                (!receiverType.includes('.') && owner(callee) === receiverType.toLowerCase())
              : !receiver || receiver === 'this'
                ? callee.evidence.path === caller.evidence.path
                : owner(callee) === receiver.toLowerCase()),
        );
        if (declarations.length !== 1) {
          for (const declaration of declarations) ambiguous.add(declaration);
          return [];
        }
        const declaration = declarations[0];
        const targets =
          declaration !== target && interfaceOwners.has(declaration.owner ?? '')
            ? methodOverrides(declaration, scoped).filter(
                (method) => method.owner && !interfaceOwners.has(method.owner),
              )
            : declarations;
        const callee = targets[0];
        if (targets.length > 1) for (const candidate of targets) ambiguous.add(candidate);
        return targets.length === 1 && referenced.includes(callee) && callee !== caller
          ? [{ caller, callee, call }]
          : [];
      }),
  );
  const chain: IndexedCallEdge[] = [],
    seen = new Set<IndexedMethod>();
  let current = target;
  while (true) {
    if (seen.has(current) || chain.length > 8) return { edges: [], ambiguous: true };
    seen.add(current);
    const incoming = edges.filter((edge) => edge.callee === current);
    if (ambiguous.has(current)) return { edges: [], ambiguous: true };
    if (!incoming.length) return { edges: chain.reverse(), ambiguous: false };
    // Repeated calls, overloads and alternative callers cannot be ordered by guessing.
    if (incoming.length !== 1) return { edges: [], ambiguous: true };
    chain.push(incoming[0]);
    current = incoming[0].caller;
  }
}

export function sameInvocation(a: Evidence, b: Evidence) {
  return overlaps(a, b) && a.startLine === b.startLine && a.endLine === b.endLine;
}
