import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Evidence } from '../shared/model';

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../web/workspace/state', async () => ({
  ...(await vi.importActual<typeof import('../web/workspace/state')>('../web/workspace/state')),
  useWorkspace: () => state.value,
}));
vi.mock('../web/layout/PageActions', () => ({
  PageActions: ({ children }: { children: React.ReactNode }) =>
    React.createElement('header', { 'data-topbar-actions': true }, children),
}));
vi.mock('../web/workspace/useSourceViewer', () => ({
  useSourceViewer: () => ({ source: {}, openSource: vi.fn(), setDefinitionPicker: vi.fn() }),
}));
vi.mock('../web/useViewedMethods', () => ({
  useViewedMethodGroup: () => ({ total: 0, viewed: 0 }),
}));
vi.mock('../web/workspace/SourcePanel', () => ({
  SourcePanel: ({
    inline,
    flow,
    ranges,
  }: {
    inline: boolean;
    flow: boolean;
    ranges?: Evidence[];
  }) =>
    React.createElement(
      'div',
      { 'data-shared-source-panel': inline && flow ? 'code-flow' : 'drawer' },
      ranges?.map(({ side, path }) => `${side}:${path}`).join(' '),
    ),
}));
import { ContractsPage } from '../web/pages/ContractsPage';

function fixture() {
  const evidence: Evidence = {
    repoId: 'r',
    path: 'protocol/api.thrift',
    side: 'head',
    startLine: 1,
    endLine: 1,
  };
  const contract = {
    id: 'c',
    repoId: 'r',
    path: evidence.path,
    title: 'Thrift',
    format: 'thrift',
    source: {
      before: 'struct A {}',
      after: 'struct A {1: optional string id}',
      patch: '+1: optional string id',
    },
    changes: ['Добавлено: 1: optional string id'],
    evidence: [evidence],
    build: {
      module: { repoId: 'r', name: 'api-module', dir: 'api', tool: 'gradle', evidence },
      generators: ['thrift-generator'],
      consumers: [],
    },
  };
  const snapshot = {
    id: 'snapshot',
    repoId: 'r',
    repoName: 'Repo',
    files: [
      {
        path: contract.path,
        oldPath: 'before.thrift',
        status: 'R',
        addedLines: [10],
        removedLines: [8],
        patch: contract.source.patch,
      },
    ],
  };
  state.value = {
    session: { id: 's', snapshots: [snapshot], contracts: [contract] },
    result: {
      changes: [{ evidence, text: 'В запросе появился необязательный идентификатор клиента.' }],
    },
    service: 'all',
    contractView: 'swagger',
    openSource: vi.fn(),
    setContractView: vi.fn(),
  };
  return { contract, snapshot, evidence };
}

it('shows summaries and filenames inside every selectable card with the shared code view beside them', () => {
  const { contract, snapshot } = fixture();
  state.value.session = {
    id: 's',
    snapshots: [snapshot],
    contracts: [
      contract,
      {
        ...contract,
        id: 'other',
        path: 'another/other.thrift',
        source: undefined,
        changes: ['Изменена схема ответа.'],
      },
    ],
  };
  const markup = renderToStaticMarkup(React.createElement(ContractsPage));
  const [menu, workspace] = markup.split('</aside>');
  expect(menu).toContain('aria-current="page"');
  expect(menu).not.toContain('aria-expanded');
  expect(menu).toContain('В запросе появился необязательный идентификатор клиента.');
  expect(menu).not.toContain('Что меняется');
  expect(menu).toMatch(
    /необязательный идентификатор клиента\.<\/button><\/span><span class="scenario-card-meta"><small[^>]*>api\.thrift<\/small>/,
  );
  expect(menu).toMatch(
    /Изменена схема ответа\.<\/button><\/span><span class="scenario-card-meta"><small[^>]*>other\.thrift<\/small>/,
  );
  expect(menu).toContain('scenario-card-title scenario-card-open');
  expect(menu).not.toMatch(/protocol\/api\.thrift|another\/other\.thrift/);
  expect(menu).not.toMatch(/api-module|thrift-generator|Собираются с ним/);
  expect(menu).not.toContain('Добавлено:');
  expect(workspace).not.toContain('В запросе появился');
  expect(workspace).toContain('data-shared-source-panel="code-flow"');
  expect(workspace).toContain('head:protocol/api.thrift base:before.thrift');
  expect(workspace).toContain('data-topbar-actions="true"');
  expect(workspace).toMatch(/aria-selected="true" aria-label="Код"/);
  expect(workspace).toMatch(/aria-label="Swagger UI" title="Swagger UI" disabled=""/);
});

it('keeps the selected description visible when an OpenAPI contract is shown in Swagger', () => {
  const { contract, snapshot, evidence } = fixture();
  state.value.session = {
    id: 's',
    snapshots: [snapshot],
    contracts: [
      {
        ...contract,
        source: undefined,
        format: 'openapi',
        after: { openapi: '3.0.0', info: { title: 'API', version: '1' }, paths: {} },
        evidence: [evidence],
      },
    ],
  };
  const markup = renderToStaticMarkup(React.createElement(ContractsPage));
  const [menu, workspace] = markup.split('</aside>');
  expect(menu).toContain('В запросе появился необязательный идентификатор клиента.');
  expect(workspace).toMatch(/aria-selected="true" aria-label="Swagger UI"/);
  expect(workspace).toContain('aria-label="Версия контракта"');
  expect(workspace).not.toContain('data-shared-source-panel');
});

it('renders one operation card with its request and response and shows a link only for a matching scenario', () => {
  const { contract, snapshot, evidence } = fixture();
  const operationPath = '/orders';
  const implementation = {
    ...evidence,
    path: 'OrdersController.kt',
    startLine: 5,
    endLine: 10,
  };
  state.value.session = {
    id: 's',
    snapshots: [snapshot],
    contracts: [
      {
        ...contract,
        source: undefined,
        format: 'openapi',
        after: {
          paths: {
            [operationPath]: {
              post: {
                operationId: 'createOrder',
                requestBody: {
                  content: { 'application/json': { schema: { title: 'OrderRequest' } } },
                },
                responses: {
                  201: { content: { 'application/json': { schema: { title: 'OrderResponse' } } } },
                },
              },
            },
          },
        },
      },
    ],
  };
  state.value.contractView = 'code';
  const menu = () => renderToStaticMarkup(React.createElement(ContractsPage)).split('</aside>')[0];
  expect(menu()).toContain('Create Order');
  expect(menu()).not.toMatch(/POST \/orders|Запрос ·|Ответ ·|OrderRequest|OrderResponse/);
  expect(menu()).not.toContain('Сценарий в «Обзоре»');
  state.value.result = {
    indexes: [
      {
        repoId: 'r',
        side: 'head',
        methods: [
          {
            owner: 'app.OrdersController',
            name: 'createOrder',
            annotations: ['@PostMapping("/orders")'],
            evidence: implementation,
          },
        ],
      },
    ],
    scenarios: [
      {
        id: 'r:head:OrdersController.kt:createOrder:signature',
        title: 'Создание заказа',
        steps: [],
        evidence: [implementation],
      },
    ],
  };
  expect(menu()).toContain('Сценарий в «Обзоре»');
  expect(menu()).toContain('Создание заказа');
  expect(menu().match(/data-menu-item/g)).toHaveLength(1);
});
