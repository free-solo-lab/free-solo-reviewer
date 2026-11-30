import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Where the open page puts its view controls: the bar of the review versions at the top. */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
const place = (element: HTMLElement | null) => {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function PageActionsSlot({ className }: { className?: string }) {
  return <div className={className} ref={place} />;
}

/** Shows the page's controls in the top bar instead of a title bar of its own. */
export function PageActions({ children }: { children: ReactNode }) {
  const target = useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
  return target ? createPortal(children, target) : null;
}
