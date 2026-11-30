// Applies the saved colour theme before the first paint; web/theme.ts keeps it up to date.
try {
  const theme = localStorage.getItem('theme');
  const dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  // The collapsed left menu, so the page does not jump; web/sidebar-collapsed.ts keeps it.
  if (localStorage.getItem('sidebarCollapsed') === '1')
    document.documentElement.dataset.sidebar = 'collapsed';
  // The section menu hidden to a strip; web/layout/MenuCollapse.tsx keeps it.
  if (localStorage.getItem('menuCollapsed') === '1')
    document.documentElement.dataset.menu = 'collapsed';
  // The section menu width the user chose; web/layout/MenuResizer.tsx keeps it.
  const menuWidth = Number(localStorage.getItem('menuWidth'));
  if (menuWidth > 0) document.documentElement.style.setProperty('--menu-chosen', `${menuWidth}px`);
} catch {}
