import { useMemo, useState } from 'react';
import type { Contract, Scenario } from '../../shared/model';
import { Empty, SwaggerView } from '../components';
import { Icon } from '../icons';
import { cx } from '../ui/cx';
import { useWorkspace } from '../workspace/state';
import styles from './ContractsPage.module.css';
import { PageActions } from '../layout/PageActions';
import { ViewSwitch } from '../ui/ViewSwitch';
import { CodeFlow } from './ScenarioCode';
import { contractCodeEntry } from '../../shared/scenario-code';
import { contractSourceSummary } from '../../shared/contract-summary';
import { t } from '../../shared/i18n';
import {
  contractOperationDescription,
  contractOperations,
  implementingScenario,
  type ContractOperation,
} from '../../shared/contract-operations';

const formats: Record<NonNullable<Contract['format']>, string> = {
  openapi: 'OpenAPI',
  'openapi-fragment': 'OpenAPI',
  thrift: 'Thrift',
  protobuf: 'Protobuf',
  graphql: 'GraphQL',
  antlr: 'ANTLR',
};
type ContractCard = {
  id: string;
  contract: Contract;
  operation?: ContractOperation;
  scenario?: Scenario;
};

export function ContractsPage() {
  const {
    session,
    result,
    reviewVersion,
    service,
    setService,
    contractId,
    setContractId,
    contractView,
    setContractView,
    setTab,
  } = useWorkspace();
  const [search, setSearch] = useState('');
  const contracts = reviewVersion ? result?.contracts : (session?.contracts ?? result?.contracts);
  const cards = useMemo(() => {
    const { operations, groupedFiles } = contractOperations(contracts ?? []);
    return (contracts ?? []).flatMap((contract): ContractCard[] => {
      if (groupedFiles.has(contract.id)) return [];
      const changed = operations.get(contract.id);
      if (!changed?.length) return [{ id: contract.id, contract }];
      return changed.map((operation) => ({
        id: `operation:${contract.id}:${operation.key}`,
        contract,
        operation,
        scenario: implementingScenario(
          contract,
          operation,
          result?.scenarios ?? [],
          result?.indexes ?? [],
        ),
      }));
    });
  }, [contracts, result?.scenarios, result?.indexes]);
  if (!session) return null;

  const snapshotOf = (c: Contract) =>
    session.snapshots.find((snapshot) => snapshot.repoId === c.repoId);
  const fileOf = (c: Contract) => snapshotOf(c)?.files.find((file) => file.path === c.path);
  const repoName = (repoId: string) =>
    session.snapshots.find((snapshot) => snapshot.repoId === repoId)?.repoName ?? repoId;
  const query = search.trim().toLowerCase();
  const visible = cards.filter(
    ({ contract: c, operation }) =>
      (service === 'all' || c.repoId === service) &&
      `${c.title} ${c.path} ${formats[c.format ?? 'openapi']} ${repoName(c.repoId)} ${operation?.key ?? ''} ${operation?.name ?? ''} ${operation?.summary ?? ''}`
        .toLowerCase()
        .includes(query),
  );
  const selected =
    visible.find((card) => card.id === contractId) ??
    visible.find((card) => card.contract.id === contractId) ??
    visible[0];
  const contract = selected?.contract;
  const operation = selected?.operation;
  const related = new Set([
    ...(operation?.files ?? []),
    ...Object.keys(operation?.ranges.before ?? {}),
    ...Object.keys(operation?.ranges.after ?? {}),
  ]);
  const files = contract
    ? [
        contract,
        ...(contracts ?? []).filter(
          (c) => c.id !== contract.id && c.repoId === contract.repoId && related.has(c.path),
        ),
      ]
    : [];
  const entries = files.flatMap((c) => {
    const entry = contractCodeEntry(c, fileOf(c), operation);
    return entry ? [entry] : [];
  });
  const swagger =
    !!contract &&
    (contract.format === 'openapi' || !contract.format) &&
    !!(contract.before || contract.after);
  const view = swagger && contractView === 'swagger' ? 'swagger' : 'code';
  const services = session.snapshots
    .map((snapshot) => ({
      repoId: snapshot.repoId,
      files: visible.filter(({ contract }) => contract.repoId === snapshot.repoId),
    }))
    .filter(({ files }) => files.length > 0);
  const savedDescriptions = new Map<string, Set<string>>();
  const fileKey = (repoId: string, path: string) => JSON.stringify([repoId, path]);
  for (const { evidence, text } of result?.changes ?? []) {
    const description = text.trim();
    if (!description) continue;
    const key = fileKey(evidence.repoId, evidence.path);
    if (!savedDescriptions.has(key)) savedDescriptions.set(key, new Set());
    savedDescriptions.get(key)!.add(description);
  }
  const describe = (c: Contract) => {
    const oldPath = fileOf(c)?.oldPath;
    const descriptions = new Set([
      ...(savedDescriptions.get(fileKey(c.repoId, c.path)) ?? []),
      ...(oldPath ? (savedDescriptions.get(fileKey(c.repoId, oldPath)) ?? []) : []),
    ]);
    if (descriptions.size) return [...descriptions];
    return c.source && c.format !== 'openapi'
      ? contractSourceSummary(c.format, c.source.before, c.source.after)
      : c.changes;
  };
  return (
    <>
      <aside className="secondary-menu scenarios-menu" aria-label={t('Contracts menu')}>
        <div className="tests-menu-heading">
          <h2>{t('Contracts')}</h2>
          <span>{visible.length}</span>
        </div>
        <div className="tests-filter">
          <label className="menu-search">
            <Icon name="search" size={15} />
            <input
              aria-label={t('Search contracts')}
              placeholder={t('Find a contract…')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {session.snapshots.length > 1 && (
            <select
              aria-label={t('Contract service')}
              value={service}
              onChange={(event) => setService(event.target.value)}
            >
              <option value="all">{t('All services')}</option>
              {session.snapshots.map((snapshot) => (
                <option key={snapshot.repoId} value={snapshot.repoId}>
                  {snapshot.repoName}
                </option>
              ))}
            </select>
          )}
        </div>
        <nav className="scenario-menu-list" aria-label={t('Changed contracts')}>
          {services.map(({ repoId, files }) => (
            <div key={repoId} className={styles.service}>
              {services.length > 1 && <h3 className="scenario-menu-group">{repoName(repoId)}</h3>}
              {files.map(({ id, contract: c, operation, scenario }) => {
                const active = id === selected?.id;
                const description = operation
                  ? contractOperationDescription(operation, scenario?.title)
                  : describe(c).join('\n');
                const filename = c.path.split('/').at(-1) ?? c.path;
                const fileLabel = `contract-file-${encodeURIComponent(id)}`;
                return (
                  <div key={id} className="scenario-card-wrap">
                    <div className={cx('scenario-card', active && 'active')}>
                      <span className="scenario-card-head">
                        <button
                          type="button"
                          data-menu-item
                          className={cx('scenario-card-title scenario-card-open', styles.title)}
                          aria-current={active ? 'page' : undefined}
                          aria-describedby={description ? fileLabel : undefined}
                          onClick={() => {
                            if (!active) setContractId(id);
                          }}
                        >
                          {description || filename}
                        </button>
                      </span>
                      {description && (
                        <span className="scenario-card-meta">
                          <small id={fileLabel} className="scenario-menu-services">
                            {filename}
                          </small>
                          {scenario && (
                            <button
                              type="button"
                              className={cx('text-button', styles.implementation)}
                              onClick={() =>
                                setTab('overview', { scenario: scenario.id, view: 'code' })
                              }
                            >
                              {t('Open implementation scenario')}
                              <Icon name="arrowRight" size={12} />
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          {!visible.length && (
            <p className="tests-menu-empty">
              {query ? t('No contracts found') : t('No changed contracts')}
            </p>
          )}
        </nav>
      </aside>
      {contract ? (
        <section className="overview-workspace" aria-label={contract.title}>
          <PageActions>
            <ViewSwitch
              view={view}
              onView={setContractView}
              label={t('Contract view')}
              options={[
                ['code', t('Code')],
                ['swagger', 'Swagger UI'],
              ]}
              icons={{ code: 'code', swagger: 'contracts' }}
              disabled={swagger ? [] : ['swagger']}
            />
          </PageActions>
          {contract.error && (
            <p className="error-text" role="alert">
              {contract.error}
            </p>
          )}
          {view === 'swagger' ? (
            <div className="overview-workspace-content">
              <SwaggerView key={contract.id} contract={contract} />
            </div>
          ) : (
            <CodeFlow
              key={selected?.id}
              entries={() => entries}
              dependency={selected}
              requiresIndex={false}
              loading={t('Loading the contract code…')}
              empty={t('The contract code is unavailable.')}
            />
          )}
        </section>
      ) : (
        <div className={styles.empty}>
          <Empty title={query ? t('No contracts found') : t('No changed contracts')}>
            {!query &&
              t(
                'Shows changed OpenAPI, Thrift, Protobuf, GraphQL and ANTLR files, including specification fragments.',
              )}
          </Empty>
        </div>
      )}
    </>
  );
}
