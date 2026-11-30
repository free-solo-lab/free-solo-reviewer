import { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { useWorkspace } from '../workspace/state';
import { tabs } from '../workspace/tabs';
import { t } from '../../shared/i18n';

const key = 'menuCollapsed';
function stored() {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/**
 * Hides the section menu to a narrow strip and brings it back; remembered in this browser.
 * The root carries `data-menu="collapsed"` so the page takes the room; public/theme.js sets it
 * before the first paint.
 */
export function MenuCollapse() {
  const { tab } = useWorkspace();
  const [collapsed, setCollapsed] = useState(stored);
  useEffect(() => {
    if (collapsed) document.documentElement.dataset.menu = 'collapsed';
    else delete document.documentElement.dataset.menu;
    try {
      if (collapsed) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {}
  }, [collapsed]);
  const name =
    tab === 'overview' ? t('Scenario overview') : (tabs.find(([id]) => id === tab)?.[1] ?? '');
  return collapsed ? (
    <button
      className="menu-strip"
      onClick={() => setCollapsed(false)}
      aria-label={t('Show the menu: {0}', name)}
      title={t('Show the menu')}
    >
      <Icon name="arrowRight" size={15} />
      <span>{name}</span>
    </button>
  ) : (
    <button
      className="menu-hide"
      onClick={() => setCollapsed(true)}
      title={t('Hide the menu to give the page more room')}
    >
      {t('Hide')}
      <Icon name="arrowLeft" size={14} />
    </button>
  );
}
