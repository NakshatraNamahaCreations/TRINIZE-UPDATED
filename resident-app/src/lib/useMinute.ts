import { useEffect, useState } from 'react';

/** Re-renders once a minute, so "Just now" / "5m ago" stay true while a screen stays open (QA A-15). */
export function useMinute() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const h = setInterval(() => setTick(n => n + 1), 60_000);
    return () => clearInterval(h);
  }, []);
}
