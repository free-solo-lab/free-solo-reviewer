import { useEffect, useState } from 'react';

const key = 'sidebarCollapsed';

function stored() {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/**
 * Whether the left menu shows only icons; remembered in this browser. The root carries
 * `data-sidebar="collapsed"` so the page narrows its margin; public/theme.js sets it before
 * the first paint.
 */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(stored);
  useEffect(() => {
    if (collapsed) document.documentElement.dataset.sidebar = 'collapsed';
    else delete document.documentElement.dataset.sidebar;
    try {
      if (collapsed) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {}
  }, [collapsed]);
  return [collapsed, setCollapsed] as const;
}
