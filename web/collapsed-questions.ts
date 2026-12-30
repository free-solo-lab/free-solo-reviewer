import { useSyncExternalStore } from 'react';

const key = 'collapsedQuestions';
const listeners = new Set<() => void>();
let ids: ReadonlySet<string> | undefined;

function stored(): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}
const current = () => (ids ??= stored());

export function setQuestionCollapsed(id: string, collapsed: boolean) {
  if (current().has(id) === collapsed) return;
  const next = new Set(current());
  if (collapsed) next.add(id);
  else next.delete(id);
  ids = next;
  try {
    if (next.size) localStorage.setItem(key, JSON.stringify([...next]));
    else localStorage.removeItem(key);
  } catch {}
  for (const listener of listeners) listener();
}

/**
 * Questions to Codex folded to a mark on the margin; remembered in this browser. A file is shown
 * by several scenarios at once, so every view of its code shares the state.
 */
export const useCollapsedQuestions = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    current,
    current,
  );
