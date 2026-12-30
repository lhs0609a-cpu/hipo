import { useEffect, useRef, useState } from 'react';

// Leave server-side registration intact. Cancelling only discards the UI result.
export default function useAuthSubmission(navigation) {
  const pending = useRef(null);
  const [loading, setLoading] = useState(false);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
  };
  useEffect(() => {
    const unsubscribe = navigation.addListener('blur', cancel);
    return () => {
      unsubscribe();
      pending.current?.abort();
    };
  }, [navigation]);
  const run = async work => {
    if (pending.current) return;
    const attempt = new AbortController();
    pending.current = attempt;
    setLoading(true);
    try {
      const result = await work(attempt.signal);
      if (!attempt.signal.aborted && !result.cancelled) return result;
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        setLoading(false);
      }
    }
  };
  return { loading, run, cancel };
}
