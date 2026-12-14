import { expect, it } from 'vitest';
import { indexSource } from '../server/indexer';
import { emptyModelResult, type AnalysisResult, type Scenario } from '../shared/model';
import { withDatabaseInteractions } from '../shared/sequence';

const repository = `class DestinationRepository(private val dslContext: DSLContext) {
  fun findAndLock(poolId: String): List<Destination> {
    val activePool = DSL.field(
      DSL.select(POOLS.ID).from(POOLS).where(POOLS.POOL_ID.eq(poolId)),
    )
    return dslContext.select(DESTINATIONS.ID)
      .from(DESTINATIONS)
      .where(DESTINATIONS.POOL_ID.eq(activePool))
      .and(DSL.notExists(DSL.selectOne().from(ORDERS).where(ORDERS.DESTINATION_ID.eq(DESTINATIONS.ID))))
      .forUpdate()
      .fetchInto(Destination::class.java)
  }
  fun bind(poolId: Long) {
    dslContext.insertInto(BINDINGS)
      .columns(BINDINGS.POOL_ID)
      .select(DSL.select(DSL.\`val\`(poolId)))
      .execute()
  }
  fun release(ids: Collection<Long>) {
    val deltas = dslContext.select(RESERVATIONS.USAGE_ID).from(RESERVATIONS)
      .where(RESERVATIONS.ORDER_ID.\`in\`(ids))
      .asTable("deltas")
    dslContext.update(USAGE).set(USAGE.COUNT, 0).from(deltas).execute()
  }
  fun issued(id: Long): Boolean = dslContext.fetchExists(DSL.selectOne().from(ORDERS).where(ORDERS.ID.eq(id)))
}`;
const service = `class DestinationService(private val destinationRepository: DestinationRepository) {
  fun select(poolId: String) {
    destinationRepository.findAndLock(poolId)
    destinationRepository.bind(1)
    destinationRepository.release(listOf(1))
    destinationRepository.issued(1)
  }
}`;

it('draws one step per executed statement, not per subquery or part of a query', async () => {
  const repo = await indexSource(repository, 'p2p', 'head', 'repository/DestinationRepository.kt');
  const svc = await indexSource(service, 'p2p', 'head', 'service/DestinationService.kt');
  const entry = svc.methods.find((method) => method.name === 'select')!;
  const scenario: Scenario = {
    id: 's',
    title: 'Select a destination',
    summary: '',
    confidence: 'inferred',
    evidence: [entry.evidence],
    services: ['p2p'],
    steps: [],
  };
  const result: AnalysisResult = {
    ...emptyModelResult(),
    contracts: [],
    indexes: [
      {
        repoId: 'p2p',
        side: 'head',
        methods: [...repo.methods, ...svc.methods],
        errors: [],
        filesIndexed: 2,
      },
    ],
  };
  const steps = withDatabaseInteractions(scenario, result).steps.filter(
    (step) => step.kind === 'database',
  );
  expect(steps.map((step) => step.label)).toEqual([
    'SELECT · DestinationRepository.findAndLock',
    'INSERT · DestinationRepository.bind',
    'UPDATE · DestinationRepository.release',
    'SELECT · DestinationRepository.issued',
  ]);
});
