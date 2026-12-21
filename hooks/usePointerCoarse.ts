import { useEffect, useState } from 'react';

const useMediaFlag = (query: string, fallback = false): boolean => {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return fallback;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(prev => (prev === mql.matches ? prev : mql.matches));
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
};

/** True on touch-primary devices (iPhone, iPad, Android tablets). */
export const usePointerCoarse = () => useMediaFlag('(pointer: coarse)', false);

/** True when the primary input device supports true hover (mouse/trackpad). */
export const useCanHover = () => useMediaFlag('(hover: hover)', true);
