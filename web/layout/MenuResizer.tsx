import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { t } from '../../shared/i18n';

/** The width the user dragged the section menu to; public/theme.js applies it before the first paint. */
const key = 'menuWidth';
const MIN = 200;
/** The page next to the menu keeps at least this much room. */
const PAGE_MIN = 360;
const STEP = 16;

const sidebarWidth = () => document.querySelector('aside')?.getBoundingClientRect().width ?? 0;
const menuWidth = () =>
  document.querySelector('.secondary-menu')?.getBoundingClientRect().width ?? 0;
const clamp = (width: number) =>
  Math.round(Math.max(MIN, Math.min(width, window.innerWidth - sidebarWidth() - PAGE_MIN)));
function apply(width: number | null) {
  if (width === null) document.documentElement.style.removeProperty('--menu-chosen');
  else document.documentElement.style.setProperty('--menu-chosen', `${width}px`);
}
function save(width: number | null) {
  try {
    if (width === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(width));
  } catch {}
}

/**
 * A handle on the right edge of the section menu: dragging it, or the arrow keys while it has
 * focus, change the menu width; a double click returns to the default width.
 */
export function MenuResizer() {
  const [width, setWidth] = useState<number>();
  const dragging = useRef(false);
  const resize = (next: number) => {
    const value = clamp(next);
    apply(value);
    setWidth(value);
    return value;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    document.documentElement.classList.add('menu-resizing');
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) resize(event.clientX - sidebarWidth());
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    document.documentElement.classList.remove('menu-resizing');
    save(resize(event.clientX - sidebarWidth()));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.key === 'ArrowLeft' ? -STEP : event.key === 'ArrowRight' ? STEP : 0;
    if (!delta) return;
    event.preventDefault();
    save(resize(menuWidth() + delta));
  };
  return (
    <div
      className="menu-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Menu width')}
      aria-valuenow={width}
      tabIndex={0}
      title={t('Drag to change the menu width; double-click to reset it')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => {
        apply(null);
        save(null);
        setWidth(undefined);
      }}
      onKeyDown={onKeyDown}
    />
  );
}
