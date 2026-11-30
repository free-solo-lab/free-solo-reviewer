import { useState } from 'react';
import type { IndexedMethod } from '../../shared/model';
import { Icon, IconButton } from '../icons';
import { t } from '../../shared/i18n';

const owner = (method: IndexedMethod) =>
  method.evidence.path
    .split('/')
    .pop()!
    .replace(/\.\w+$/, '');

/**
 * Opens the generated SQL of a query method in the side panel, as the diagram does. Several
 * query methods in one place are offered as a short list.
 */
export function SqlButton({
  methods,
  onOpen,
}: {
  methods: IndexedMethod[];
  onOpen: (method: IndexedMethod) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!methods.length) return null;
  if (methods.length === 1)
    return (
      <IconButton
        icon="database"
        className="sql-button"
        label={t('SQL of {0}', `${owner(methods[0])}.${methods[0].name}()`)}
        onClick={() => onOpen(methods[0])}
      />
    );
  return (
    <span
      className="sql-button-menu"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        className="sql-button sql-button-many"
        aria-expanded={open}
        title={t('SQL of the queries in this file')}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="database" size={15} />
        <small>{methods.length}</small>
      </button>
      {open && (
        <span className="sql-button-list" role="menu">
          {methods.map((method) => (
            <button
              key={`${method.evidence.path}:${method.evidence.startLine}`}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpen(method);
              }}
            >
              <code>{method.name}()</code>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
