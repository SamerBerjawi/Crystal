import { useMemo, useEffect, useState } from 'react';
import { toLocalISOString } from '../utils';

/** Refresh date-sensitive views at local midnight and when a suspended tab returns. */
export function useLocalDay(): string {
  const [day, setDay] = useState(() => toLocalISOString(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setDay(toLocalISOString(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}

export function useLocalDate(): Date {
  const day = useLocalDay();
  return useMemo(() => new Date(day + 'T00:00:00'), [day]);
}
