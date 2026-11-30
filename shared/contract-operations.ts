import { isMap, isNode, isScalar, LineCounter, parseDocument } from 'yaml';
import type { Contract, IndexedMethod, Scenario, SourceIndex } from './model.js';
import { contractDefinitions } from './contract-summary.js';
import { methodOverrides } from './code-navigation.js';
import { t } from './i18n.js';
import { overlaps } from './sequence.js';

type Spec = Record<string, unknown>;
const record = (value: unknown): Spec =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Spec) : {};
const httpMethods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'];
const identifier = /^[a-zA-Z_]\w*$/;
const graphScopes = new Set(['Query', 'Mutation', 'Subscription']);
type LineRange = { startLine: number; endLine: number };
type OperationRanges = Partial<Record<string, LineRange[]>>;

interface Operation {
  key: string;
  name: string;
  scope?: string;
  graphql?: boolean;
  http?: { method: string; path: string };
  apiTypes?: string[];
  summary?: string;
  request: string;
  response: string;
  signature: string;
  files: string[];
  ranges: OperationRanges;
}
export type ContractOperation = Omit<Operation, 'ranges'> & {
  change: 'added' | 'modified' | 'removed';
  ranges: Record<'before' | 'after', OperationRanges>;
};

function yamlRanges(text: string) {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });
  return (keys: string[]): LineRange | undefined => {
    if (doc.errors.length) return;
    const node = keys.length ? doc.getIn(keys, true) : doc.contents;
    if (!isNode(node) || !node.range) return;
    const parent = keys.length ? doc.getIn(keys.slice(0, -1), true) : undefined;
    const key = isMap(parent)
      ? parent.items.find((item) => isScalar(item.key) && String(item.key.value) === keys.at(-1))
          ?.key
      : undefined;
    const start = isScalar(key) && key.range ? key.range[0] : node.range[0];
    const end = Math.max(start, node.range[1] - 1);
    return { startLine: lines.linePos(start).line, endLine: lines.linePos(end).line };
  };
}

function fragment(text: string | null | undefined) {
  if (!text) return {};
  try {
    const doc = parseDocument(text, { uniqueKeys: true });
    // Reject cyclic YAML aliases before comparing or traversing reference graphs.
    return doc.errors.length
      ? {}
      : record(JSON.parse(JSON.stringify(doc.toJS({ maxAliasCount: 50 }))));
  } catch {
    return {};
  }
}

function businessText(value: unknown) {
  if (typeof value !== 'string') return;
  const line = value.trim().split(/\r?\n/, 1)[0]?.trim();
  return line || undefined;
}

function operationDoc(body: string, name: string, format: Contract['format']) {
  const prefix =
    format === 'protobuf' ? 'rpc[ \\t]+' : format === 'thrift' ? '[^\\n;{}]+[ \\t]+' : '';
  const declaration = new RegExp(`^[ \\t]*${prefix}${name}[ \\t]*(?:\\(|:)`, 'm').exec(body);
  if (!declaration) return;
  const above = body.slice(0, declaration.index).replace(/\r?\n$/, '');
  const lineComments = /(?:^|\n)((?:[ \t]*(?:\/\/|#)[^\n]*\n)*[ \t]*(?:\/\/|#)[^\n]*)$/.exec(above);
  if (lineComments) return businessText(lineComments[1].replace(/^[ \t]*(?:\/\/|#)[ \t]*/gm, ''));
  const block = /\/\*\*?((?:(?!\*\/)[\s\S])*)\*\/[ \t]*$/.exec(above);
  if (block) return businessText(block[1].replace(/^[ \t]*\*[ \t]*/gm, ''));
  if (format === 'graphql') return businessText(/"""([^"]*)"""[ \t]*$/.exec(above)?.[1]);
}

export function localContractReference(from: string, relative: string) {
  if (/^(?:[\w+.-]+:|\/|\\)/.test(relative)) return;
  const parts = from.split('/').slice(0, -1);
  for (const part of relative.split('/')) {
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function openApiOperations(
  contract: Contract,
  documents: Map<string, Spec>,
  locations: Map<string, ReturnType<typeof yamlRanges>>,
  routes?: string[],
): Operation[] {
  const resolve = (ref: string, from: string) => {
    const [relative, pointer = ''] = ref.split('#', 2);
    const path = relative ? localContractReference(from, relative) : from;
    if (!path || !documents.has(path) || (pointer && !pointer.startsWith('/'))) return;
    const keys = pointer
      ? pointer
          .slice(1)
          .split('/')
          .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
      : [];
    const value = keys.reduce<unknown>((parent, part) => record(parent)[part], documents.get(path));
    return value === undefined ? undefined : { path, value, keys, wholeFile: !pointer };
  };

  const document = documents.get(contract.path);
  const paths =
    routes && document
      ? routes.map((path): [string, unknown] => [path, document])
      : Object.entries(record(document?.paths));
  return paths.flatMap(([path, raw]) => {
    const ref = record(raw).$ref;
    const pathItem = typeof ref === 'string' ? resolve(ref, contract.path) : undefined;
    const owner = pathItem?.path ?? contract.path;
    const itemKeys = pathItem?.keys ?? (routes ? [] : ['paths', path]);
    const inherited = record(pathItem?.value ?? raw);
    return httpMethods.flatMap((method): Operation[] => {
      const definition = inherited[method];
      if (!definition || typeof definition !== 'object') return [];
      const operation = record(definition);
      const files = new Set<string>();
      const references = new Map<string, unknown>();
      const covered = new Set<string>();
      const ranges: OperationRanges = {};
      const addRange = (file: string, keys: string[]) => {
        const range = locations.get(file)?.(keys);
        if (range) (ranges[file] ??= []).push(range);
      };
      addRange(owner, [...itemKeys, method]);
      if (inherited.parameters) addRange(owner, [...itemKeys, 'parameters']);
      if (pathItem) addRange(contract.path, ['paths', path, '$ref']);
      if (pathItem?.wholeFile && owner !== contract.path) files.add(owner);
      const collect = (value: unknown, from: string) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          value.forEach((item) => collect(item, from));
          return;
        }
        const node = record(value);
        if (typeof node.$ref === 'string') {
          const key = JSON.stringify([from, node.$ref]);
          if (!covered.has(key) && covered.size < 250) {
            covered.add(key);
            const target = resolve(node.$ref, from);
            if (target) {
              references.set(key, target.value);
              if (target.wholeFile && target.path !== contract.path) files.add(target.path);
              addRange(target.path, target.keys);
              collect(target.value, target.path);
            }
          }
        }
        for (const item of Object.values(node)) collect(item, from);
      };
      const request = [inherited.parameters, operation.parameters, operation.requestBody];
      collect(request, owner);
      collect(operation.responses, owner);
      const resolveNode = (value: unknown) => {
        const node = record(value);
        return typeof node.$ref === 'string' ? record(resolve(node.$ref, owner)?.value) : node;
      };
      const bodies = resolveNode(operation.requestBody);
      const typeName = (value: unknown): string => {
        const schema = record(value);
        if (typeof schema.title === 'string') return schema.title;
        if (typeof schema.$ref === 'string')
          return (
            schema.$ref
              .split('/')
              .at(-1)
              ?.replace(/\.(?:ya?ml|json)$/i, '') ?? ''
          );
        return schema.type === 'array' ? typeName(schema.items) : '';
      };
      const contentLabels = (value: Spec) => [
        ...Object.entries(record(value.content)).map(
          ([media, format]) => typeName(record(format).schema) || media,
        ),
        ...(value.schema ? [typeName(value.schema)].filter(Boolean) : []),
      ];
      const media = contentLabels(bodies);
      const parameters = request.slice(0, 2).flatMap((items) =>
        Array.isArray(items)
          ? items.flatMap((item) => {
              const parameter = resolveNode(item);
              if (typeof parameter.name !== 'string') return [];
              const shape = typeName(parameter.schema);
              return [shape ? `${parameter.name} (${shape})` : parameter.name];
            })
          : [],
      );
      const responses = Object.entries(record(operation.responses))
        .map(([code, response]) => {
          const types = [...new Set(contentLabels(resolveNode(response)))].join(', ');
          return types ? `${code} (${types})` : code;
        })
        .join(', ');
      const name = typeof operation.operationId === 'string' ? operation.operationId : '';
      return [
        {
          key: method + ' ' + path,
          name,
          http: { method, path },
          apiTypes: Array.isArray(operation.tags)
            ? operation.tags
                .filter((tag): tag is string => typeof tag === 'string')
                .map(
                  (tag) =>
                    tag.replace(/(^|[^\w]|_)+(\w)/g, (_, _separator, letter: string) =>
                      letter.toUpperCase(),
                    ) + 'Api',
                )
            : undefined,
          summary: businessText(operation.summary) ?? businessText(operation.description),
          request:
            [...new Set([...parameters, ...media])].join(', ') ||
            (operation.requestBody ? t('request body') : ''),
          response: responses,
          signature: canonical([
            definition,
            inherited.parameters,
            [...references].sort(([a], [b]) => a.localeCompare(b)),
          ]),
          files: [...files],
          ranges,
        },
      ];
    });
  });
}

function canonical(value: unknown) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}

function idlOperations(contract: Contract, text: string): Operation[] {
  if (!['protobuf', 'thrift', 'graphql'].includes(contract.format ?? '')) return [];
  const definitions = contractDefinitions(text);
  const operations: Operation[] = [];
  const lines = new LineCounter();
  lines.addNewLine(0);
  for (const newline of text.matchAll(/\n/g)) lines.addNewLine(newline.index + 1);
  const range = (start: number, end: number): LineRange => ({
    startLine: lines.linePos(start).line,
    endLine: lines.linePos(end).line,
  });
  const add = (
    scope: string,
    name: string,
    request: string,
    response: string,
    definition: NonNullable<ReturnType<typeof definitions.get>>,
    start: number,
    end: number,
  ) => {
    const seen = new Set<string>();
    const related: string[][] = [];
    const sources = [range(definition.tokenOffsets[start], definition.tokenOffsets[end])];
    const visit = (value: string) => {
      for (const type of value.match(/[a-zA-Z_]\w*/g) ?? []) {
        if (seen.has(type)) continue;
        seen.add(type);
        const model = definitions.get(type);
        if (!model || model.kind === 'service') continue;
        related.push(model.body);
        sources.push(range(model.start, model.end));
        visit(model.body.join(' '));
      }
    };
    visit(request + ' ' + response);
    operations.push({
      key: scope + '.' + name,
      scope,
      graphql: contract.format === 'graphql',
      summary: operationDoc(definition.source, name, contract.format),
      name,
      request,
      response,
      files: [],
      signature: JSON.stringify([definition.body.slice(start, end + 1), related]),
      ranges: { [contract.path]: sources },
    });
  };
  for (const [scope, definition] of definitions) {
    const body = definition.body;
    if (contract.format === 'graphql' && definition.kind === 'type' && graphScopes.has(scope)) {
      for (let i = 0; i < body.length; i++) {
        const name = body[i];
        if (!identifier.test(name)) continue;
        let at = i + 1;
        let request = '';
        if (body[at] === '(') {
          const end = body.indexOf(')', at + 1);
          if (end < 0) break;
          request = body.slice(at + 1, end).join(' ');
          at = end + 1;
        }
        if (body[at] !== ':' || !body[at + 1]) continue;
        const type = at + 1;
        at = type + (body[type] === '[' ? 2 : 1);
        while (body[at] === ']' || body[at] === '!') at++;
        const response = body.slice(type, at).join('');
        add(scope, name, request, response, definition, i, at - 1);
        i = at - 1;
      }
      continue;
    }
    if (definition.kind !== 'service') continue;
    if (contract.format === 'protobuf') {
      const type = (parts: string[]) => parts.join(' ').replace(/\s*\.\s*/g, '.');
      for (let i = 0; i < body.length; i++) {
        const name = body[i + 1] ?? '';
        if (body[i] !== 'rpc' || !identifier.test(name) || body[i + 2] !== '(') continue;
        const inputEnd = body.indexOf(')', i + 3);
        if (inputEnd < 0 || body[inputEnd + 1] !== 'returns' || body[inputEnd + 2] !== '(')
          continue;
        const outputEnd = body.indexOf(')', inputEnd + 3);
        if (outputEnd < 0) continue;
        let end = outputEnd;
        if (body[end + 1] === ';') end++;
        else if (body[end + 1] === '{') {
          end++;
          let depth = 1;
          while (depth && end + 1 < body.length) {
            end++;
            if (body[end] === '{') depth++;
            if (body[end] === '}') depth--;
          }
        }
        add(
          scope,
          name,
          type(body.slice(i + 3, inputEnd)),
          type(body.slice(inputEnd + 3, outputEnd)),
          definition,
          i,
          end,
        );
        i = end;
      }
    } else if (contract.format === 'thrift') {
      let start = 0;
      for (let i = 0; i < body.length; i++) {
        if ([',', ';'].includes(body[i])) {
          start = i + 1;
          continue;
        }
        if (body[i] !== '(') continue;
        const name = body[i - 1] ?? '';
        let end = i + 1;
        while (end < body.length && body[end] !== ')') end++;
        const response = body
          .slice(start, i - 1)
          .join(' ')
          .trim();
        if (identifier.test(name) && name !== 'throws' && response && end < body.length) {
          const request = body
            .slice(i + 1, end)
            .join(' ')
            .trim();
          add(scope, name, request, response, definition, start, end);
        }
        start = end + 1;
        i = end;
      }
    }
  }
  return operations;
}

/** Changed operations and the standalone schema files absorbed into their request/response. */
export function contractOperations(contracts: Contract[]) {
  const operations = new Map<string, ContractOperation[]>();
  const groupedFiles = new Set<string>();
  for (const repoId of new Set(contracts.map((contract) => contract.repoId))) {
    const local = contracts.filter((contract) => contract.repoId === repoId);
    const fragments = new Map(
      local.filter((c) => c.format === 'openapi-fragment').map((c) => [c.path, c]),
    );
    const documents = (side: 'before' | 'after') =>
      new Map(
        local.flatMap((c): [string, Spec][] => {
          if (c[side]) return [[c.path, c[side]]];
          if (c.format === 'openapi-fragment' && c.source?.[side])
            return [[c.path, fragment(c.source[side])]];
          return [];
        }),
      );
    const beforeDocs = documents('before');
    const afterDocs = documents('after');
    const locations = (side: 'before' | 'after', docs: Map<string, Spec>) =>
      new Map(
        local.flatMap((contract): [string, ReturnType<typeof yamlRanges>][] => {
          const text = contract.source?.[side];
          return text && docs.has(contract.path) ? [[contract.path, yamlRanges(text)]] : [];
        }),
      );
    const beforeLocations = locations('before', beforeDocs);
    const afterLocations = locations('after', afterDocs);
    for (const contract of local) {
      const openApi =
        contract.format === 'openapi' ||
        !!(contract.before || contract.after) ||
        !!contract.openApiPaths;
      const before = openApi
        ? openApiOperations(contract, beforeDocs, beforeLocations, contract.openApiPaths?.before)
        : idlOperations(contract, contract.source?.before ?? '');
      const after = openApi
        ? openApiOperations(contract, afterDocs, afterLocations, contract.openApiPaths?.after)
        : idlOperations(contract, contract.source?.after ?? '');
      const previous = new Map(before.map((item) => [item.key, item]));
      const current = new Map(after.map((item) => [item.key, item]));
      const changes: ContractOperation[] = [];
      for (const key of new Set([...current.keys(), ...previous.keys()])) {
        const old = previous.get(key),
          next = current.get(key);
        if (old?.signature === next?.signature) continue;
        const operation = next ?? old!;
        const files = [...new Set([...(next?.files ?? []), ...(old?.files ?? [])])];
        for (const path of files) {
          const related = fragments.get(path);
          if (related) groupedFiles.add(related.id);
        }
        changes.push({
          ...operation,
          files,
          ranges: { before: old?.ranges ?? {}, after: next?.ranges ?? {} },
          change: !old ? 'added' : !next ? 'removed' : 'modified',
        });
      }
      if (changes.length) operations.set(contract.id, changes);
    }
    const descriptions = new Map<string, Set<string>>();
    for (const contract of local) {
      for (const operation of operations.get(contract.id) ?? []) {
        if (!operation.http || !operation.name || !operation.summary) continue;
        const name = operation.name.toLowerCase();
        if (!descriptions.has(name)) descriptions.set(name, new Set());
        descriptions.get(name)!.add(operation.summary);
      }
    }
    for (const contract of local.filter((c) => c.format === 'protobuf' || c.format === 'thrift')) {
      for (const operation of operations.get(contract.id) ?? []) {
        const matched = descriptions.get(operation.name.toLowerCase());
        if (!operation.summary && matched?.size === 1) operation.summary = [...matched][0];
      }
    }
  }
  return { operations, groupedFiles };
}

export function contractOperationDescription(operation: ContractOperation, scenarioTitle?: string) {
  const words = (
    operation.name ||
    operation.http?.path
      .split('/')
      .filter((part) => part && !part.startsWith('{'))
      .slice(-2)
      .join(' ') ||
    ''
  )
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ');
  return (
    operation.summary ||
    businessText(scenarioTitle) ||
    (words ? words[0].toUpperCase() + words.slice(1) : t('API operation'))
  );
}

function literalRoute(method: IndexedMethod, operation: ContractOperation) {
  const http = operation.http;
  if (!http) return false;
  return method.annotations.some((annotation) => {
    const routes = /^@(?:[\w.]+\.)?(\w+)Mapping\((.*)\)$/.exec(annotation.replace(/\s+/g, ' '));
    if (!routes) return false;
    const [, verb, args] = routes;
    const methodMatches =
      verb === 'Request'
        ? new RegExp('\\bRequestMethod\\.' + http.method.toUpperCase() + '\\b').test(args)
        : verb.toLowerCase() === http.method;
    if (!methodMatches) return false;
    const path = /(?:^|,)\s*(?:(?:path|value)\s*=\s*)?"([^"]*)"\s*(?=,|$)/.exec(args);
    return path?.[1] === http.path;
  });
}

/** Resolve only an implementation supported by the index and a single existing scenario. */
export function implementingScenario(
  contract: Contract,
  operation: ContractOperation,
  scenarios: Scenario[],
  indexes: SourceIndex[],
): Scenario | undefined {
  if (operation.change === 'removed') return;
  const repos = new Set([
    contract.repoId,
    ...(contract.build?.consumers.map((item) => item.repoId) ?? []),
  ]);
  const eligible = indexes.filter((index) => index.side === 'head' && repos.has(index.repoId));
  const matches = eligible.flatMap((index) => {
    const types = new Map(index.types?.map((type) => [type.qualifiedName, type]));
    return index.methods.flatMap((method): IndexedMethod[] => {
      const type = types.get(method.owner ?? '');
      if (operation.http && literalRoute(method, operation)) {
        if (type?.kind !== 'interface') return [method];
        return methodOverrides(method, [index]).filter(
          (candidate) => types.get(candidate.owner ?? '')?.kind === 'class',
        );
      }
      if (type?.kind === 'interface') return [];
      if (operation.http) {
        if (operation.name !== method.name || !operation.apiTypes?.length) return [];
        if (
          !/\boverride\b/.test(method.signature) &&
          !method.annotations.some((annotation) => /^@(?:[\w.]+\.)?Override$/.test(annotation))
        )
          return [];
        const generated = type?.parents.some((parent) => {
          const name = parent.split('.').at(-1);
          return (
            !!name &&
            operation.apiTypes?.includes(name) &&
            (parent.includes('.api.') ||
              type.imports.some((path) => path.includes('.api.') && path.endsWith('.' + name)))
          );
        });
        return generated ? [method] : [];
      }
      if (operation.graphql) {
        const resolver = method.annotations.some((annotation) => {
          const mapping = new RegExp(
            `^@(?:[\\w.]+\\.)?${operation.scope}Mapping(?:\\((.*)\\))?$`,
          ).exec(annotation);
          if (!mapping) return false;
          const name = /"([^"]+)"/.exec(mapping[1] ?? '')?.[1];
          return (name ?? method.name) === operation.name;
        });
        return resolver ? [method] : [];
      }
      if (
        !operation.scope ||
        (method.name !== operation.name &&
          method.name !== operation.name[0].toLowerCase() + operation.name.slice(1))
      )
        return [];
      const service = operation.scope;
      const implementation = type?.parents.some((parent) =>
        [parent, ...type.imports.filter((path) => path.endsWith('.' + parent))].some(
          (candidate) => {
            const parts = candidate.split('.');
            const last = parts.at(-1);
            return (
              (parts.at(-2) === service && (last === 'Iface' || last === 'AsyncIface')) ||
              last === service + 'ImplBase' ||
              last === service + 'CoroutineImplBase'
            );
          },
        ),
      );
      return implementation ? [method] : [];
    });
  });
  const matched = scenarios.filter((scenario) =>
    matches.some((method) => {
      const { repoId, path, side } = method.evidence;
      if (scenario.id.startsWith(`${repoId}:${side}:${path}:${method.name}:`)) return true;
      const owner =
        method.owner?.split('.').at(-1) ??
        path
          .split('/')
          .at(-1)
          ?.replace(/\.[^.]+$/, '');
      const endpoint = owner + '.' + method.name;
      return scenario.steps.some(
        (step) =>
          step.kind === 'call' &&
          step.label
            .split(/→|->/)
            .slice(0, 2)
            .some((label) => label.trim().split(/[\s(:]/, 1)[0] === endpoint) &&
          step.evidence.some((ref) => overlaps(ref, method.evidence)),
      );
    }),
  );
  return matched.length === 1 ? matched[0] : undefined;
}
