import { contractCodeEntry, scopedSourceRows } from '../shared/scenario-code';
import { sourceDiffRows } from '../shared/source-diff';
import { expect, it } from 'vitest';
import type { Contract, Evidence, IndexedMethod, Scenario, SourceIndex } from '../shared/model';
import {
  contractOperationDescription,
  contractOperations,
  implementingScenario,
} from '../shared/contract-operations';

function contract(path: string, data: Partial<Contract>): Contract {
  return {
    id: path,
    path,
    repoId: 'repo',
    title: path,
    before: null,
    after: null,
    evidence: [],
    reconstructed: false,
    changes: [],
    ...data,
  };
}

const orderEndpoint = {
  operationId: 'createOrder',
  summary: 'Create an order',
  tags: ['orders'],
  requestBody: {
    content: { 'application/json': { schema: { $ref: './CreateOrder.yaml' } } },
  },
  responses: {
    201: { content: { 'application/json': { schema: { $ref: './Order.yaml' } } } },
  },
};
const orderApi = contract('api/openapi.yaml', {
  format: 'openapi',
  before: { paths: { '/orders': { get: { operationId: 'listOrders' } } } },
  after: { paths: { '/orders': { get: { operationId: 'listOrders' }, post: orderEndpoint } } },
});

it('keeps request and response fragments with the changed HTTP method, without a row for each schema', () => {
  const contracts = [
    orderApi,
    contract('api/CreateOrder.yaml', {
      format: 'openapi-fragment',
      source: { before: null, after: 'type: object', patch: '' },
    }),
    contract('api/Order.yaml', {
      format: 'openapi-fragment',
      source: { before: null, after: 'type: object', patch: '' },
    }),
    contract('api/Unrelated.yaml', {
      format: 'openapi-fragment',
      source: { before: null, after: 'type: object', patch: '' },
    }),
  ];
  const { operations, groupedFiles } = contractOperations(contracts);
  expect(operations.get(orderApi.id)).toEqual([
    expect.objectContaining({
      change: 'added',
      http: { method: 'post', path: '/orders' },
      request: 'CreateOrder',
      response: '201 (Order)',
      files: ['api/CreateOrder.yaml', 'api/Order.yaml'],
    }),
  ]);
  expect([...groupedFiles]).toEqual(['api/CreateOrder.yaml', 'api/Order.yaml']);
  expect(contractOperationDescription(operations.get(orderApi.id)![0])).toBe('Create an order');
});

it('reports an RPC whose request changed without splitting it from its response, and skips unaffected RPCs', () => {
  const schema = `message ListRequest {}
message ListReply {}
message CreateRequest { string key = 1; }
message CreateReply {}
service Orders {
  rpc List(ListRequest) returns (ListReply);
  // Places an order for the customer.
  rpc Create(CreateRequest) returns (CreateReply);
}`;
  const rpc = contract('order.proto', {
    format: 'protobuf',
    source: { before: schema, after: schema.replace('string key', 'int32 key'), patch: '' },
  });
  const { operations } = contractOperations([rpc]);
  expect(operations.get(rpc.id)).toEqual([
    expect.objectContaining({
      name: 'Create',
      change: 'modified',
      request: 'CreateRequest',
      response: 'CreateReply',
    }),
  ]);
  expect(contractOperationDescription(operations.get(rpc.id)![0])).toBe(
    'Places an order for the customer.',
  );
});

it('groups Thrift and GraphQL operations with their declared inputs and outputs', () => {
  const thrift = contract('order.thrift', {
    format: 'thrift',
    source: {
      before: null,
      after: 'service Orders { Order create(1: CreateOrder input); }',
      patch: '',
    },
  });
  const graphql = contract('order.graphql', {
    format: 'graphql',
    source: {
      before: null,
      after: 'type Mutation { create(input: CreateOrder!): Order! }',
      patch: '',
    },
  });
  const { operations } = contractOperations([thrift, graphql]);
  expect(operations.get(thrift.id)).toEqual([
    expect.objectContaining({
      name: 'create',
      request: '1 : CreateOrder input',
      response: 'Order',
    }),
  ]);
  expect(operations.get(graphql.id)).toEqual([
    expect.objectContaining({
      name: 'create',
      request: 'input : CreateOrder !',
      response: 'Order!',
    }),
  ]);
});

it('links only an existing, unambiguous implementation scenario supported by source evidence', () => {
  const operation = contractOperations([orderApi]).operations.get(orderApi.id)![0];
  const evidence: Evidence = {
    repoId: orderApi.repoId,
    path: 'OrdersController.kt',
    side: 'head',
    startLine: 4,
    endLine: 8,
  };
  const implementation: IndexedMethod = {
    name: 'createOrder',
    owner: 'app.OrdersController',
    signature: 'override fun createOrder()',
    calls: [],
    annotations: ['@PostMapping("/orders")'],
    evidence,
  };
  const index: SourceIndex = {
    repoId: orderApi.repoId,
    side: 'head',
    methods: [implementation],
    errors: [],
    filesIndexed: 1,
  };
  const scenario: Scenario = {
    id: 'implementation',
    title: 'Creates an order',
    summary: '',
    confidence: 'inferred',
    evidence: [evidence],
    services: [orderApi.repoId],
    steps: [
      {
        id: 'call',
        from: orderApi.repoId,
        to: orderApi.repoId,
        kind: 'call',
        label: 'Router.dispatch → OrdersController.createOrder()',
        evidence: [evidence],
        branch: '',
        confidence: 'inferred',
        change: 'added',
      },
    ],
  };
  expect(implementingScenario(orderApi, operation, [], [index])).toBeUndefined();
  expect(implementingScenario(orderApi, operation, [scenario], [index])).toEqual(scenario);
  expect(
    implementingScenario(orderApi, operation, [scenario, { ...scenario, id: 'second' }], [index]),
  ).toBeUndefined();
  implementation.annotations = [];
  expect(implementingScenario(orderApi, operation, [scenario], [index])).toBeUndefined();
  index.types = [
    {
      name: 'OrdersController',
      qualifiedName: implementation.owner!,
      kind: 'class',
      parents: ['OrdersApi'],
      imports: ['contracts.orders.api.OrdersApi'],
      evidence,
    },
  ];
  expect(implementingScenario(orderApi, operation, [scenario], [index])).toEqual(scenario);
});

it('shows separately scoped RPC declarations and request and response types in one changed file', () => {
  const before = `message FirstRequest { string old_first = 1; }
message FirstResponse {}
message SecondRequest { string old_second = 1; }
message SecondResponse {}
service Orders {
  rpc First(FirstRequest) returns (FirstResponse);
  rpc Second(SecondRequest) returns (SecondResponse);
}
`;
  const after = before.replace('old_first', 'new_first').replace('old_second', 'new_second');
  const patch = [
    '@@ -1,8 +1,8 @@',
    '-message FirstRequest { string old_first = 1; }',
    '+message FirstRequest { string new_first = 1; }',
    ' message FirstResponse {}',
    '-message SecondRequest { string old_second = 1; }',
    '+message SecondRequest { string new_second = 1; }',
    ...after
      .trimEnd()
      .split('\n')
      .slice(3)
      .map((line) => ' ' + line),
  ].join('\n');
  const rpc = contract('orders.proto', { format: 'protobuf', source: { before, after, patch } });
  const file = {
    path: rpc.path,
    oldPath: 'previous.proto',
    patch,
    status: 'R',
    addedLines: [1, 3],
    removedLines: [1, 3],
  };
  const operations = contractOperations([rpc]).operations.get(rpc.id)!;
  expect(operations.map((method) => method.name)).toEqual(['First', 'Second']);
  const selected = operations.map((operation) => {
    const entry = contractCodeEntry(rpc, file, operation)!;
    const rows = sourceDiffRows(after, entry.evidence, file);
    return {
      id: entry.id,
      strict: entry.strictRanges,
      text: scopedSourceRows(rows, entry.ranges, entry.strictRanges)
        .map(({ text }) => text)
        .join('\n'),
    };
  });
  expect(selected[0]).toMatchObject({ strict: true, text: expect.stringContaining('rpc First') });
  expect(selected[0].text).toContain('old_first');
  expect(selected[0].text).toContain('new_first');
  expect(selected[0].text).toContain('message FirstResponse');
  expect(selected[0].text).not.toMatch(/rpc Second|old_second|new_second/);
  expect(selected[1]).toMatchObject({ strict: true, text: expect.stringContaining('rpc Second') });
  expect(selected[1].text).not.toMatch(/rpc First|old_first|new_first/);
  expect(selected[0].id).not.toBe(selected[1].id);
});

it('scopes OpenAPI methods by key and includes only the referenced local schema', () => {
  const yaml = `openapi: 3.0.0
paths:
  /items:
    get:
      summary: Look up items
      responses:
        '200':
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Item'
    post:
      summary: Create an item
components:
  schemas:
    Item:
      type: object
    Unrelated:
      type: object
`;
  const api = contract('openapi.yaml', {
    format: 'openapi',
    source: { before: null, after: yaml, patch: '' },
    after: {
      paths: {
        '/items': {
          get: {
            summary: 'Look up items',
            responses: {
              200: {
                content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } },
              },
            },
          },
          post: { summary: 'Create an item' },
        },
      },
      components: { schemas: { Item: { type: 'object' }, Unrelated: { type: 'object' } } },
    },
  });
  const [get, post] = contractOperations([api]).operations.get(api.id)!;
  for (const [operation, present, absent] of [
    [get, /get:|Item:/, /post:|Unrelated:/],
    [post, /post:/, /get:|Item:/],
  ] as const) {
    const entry = contractCodeEntry(api, undefined, operation)!;
    const rows = scopedSourceRows(
      sourceDiffRows(yaml, entry.evidence),
      entry.ranges,
      entry.strictRanges,
    );
    const code = rows.map((row) => row.text).join('\n');
    expect(entry.strictRanges).toBe(true);
    expect(code).toMatch(present);
    expect(code).not.toMatch(absent);
  }
  expect(get.ranges.after[api.path]).toContainEqual({ startLine: 16, endLine: 17 });
});
