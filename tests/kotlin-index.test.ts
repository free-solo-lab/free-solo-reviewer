import { describe, expect, it } from 'vitest';
import { indexSource } from '../server/indexer';

describe('Kotlin index', () => {
  it('reads classes and methods with trailing commas in full', async () => {
    const source = `class OrderService(
  private val repository: OrderRepository,
  private val clock: Clock,
) : BaseService() {
  fun register(
    id: String,
    amount: Long,
  ): Order {
    if (!repository.exists(id)) error("missing")
    return repository.save(Order(id, amount))
  }
}`;
    const index = await indexSource(source, 'repo', 'head', 'OrderService.kt');
    expect(index.errors).toEqual([]);
    expect(index.types?.map((type) => [type.qualifiedName, type.parents])).toEqual([
      ['OrderService', ['BaseService']],
    ]);
    const method = index.methods.find((method) => method.name === 'register')!;
    expect(method.owner).toBe('OrderService');
    expect(method.callSites?.map((site) => [site.receiver, site.name])).toEqual(
      expect.arrayContaining([
        ['repository', 'exists'],
        ['repository', 'save'],
      ]),
    );
  });
  it('keeps calls with type arguments that stand as statements', async () => {
    const source = `fun main(args: Array<String>) {
  runApplication<App>(*args)
}
fun check() {
  assertThrows<IllegalStateException> { start() }
}`;
    const index = await indexSource(source, 'repo', 'head', 'App.kt');
    expect(index.methods.find((m) => m.name === 'main')?.callSites?.map((s) => s.name)).toEqual([
      'runApplication',
    ]);
    expect(index.methods.find((m) => m.name === 'check')?.callSites?.map((s) => s.name)).toEqual(
      expect.arrayContaining(['assertThrows', 'start']),
    );
  });
});
