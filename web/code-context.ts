import { useState } from 'react';
import { CODE_CONTEXTS, type CodeContext } from '../shared/source-folds';

const key = 'codeContext';

function stored(): CodeContext {
  try {
    const value = localStorage.getItem(key);
    if (CODE_CONTEXTS.includes(value as CodeContext)) return value as CodeContext;
  } catch {}
  return 'method';
}

/** How much unchanged code the diff keeps around changes; remembered in this browser. */
export function useCodeContext() {
  const [context, setContext] = useState(stored);
  const choose = (next: CodeContext) => {
    setContext(next);
    try {
      localStorage.setItem(key, next);
    } catch {}
  };
  return [context, choose] as const;
}
