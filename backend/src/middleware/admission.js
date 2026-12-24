// Bound simultaneous ORM work without counting long-lived event streams.
// Leave headroom for health checks and the settlement worker.
module.exports = function admission(limit = 1400) {
  let active = 0;
  const pending = [];
  let timer;
  function drain() {
    clearTimeout(timer);
    timer = null;
    while (active < limit && pending.length) {
      const job = pending.shift();
      if (job.res.destroyed || job.req.aborted) continue;
      if (Date.now() - job.start > 12000) {
        job.res
          .set('Retry-After', '3')
          .status(503)
          .json({ error: '요청이 많아 접수하지 못했어요. 잠시 후 다시 시도하세요.' });
        continue;
      }
      enter(job);
    }
    if (pending.length) wake();
  }
  function wake() {
    if (!timer) timer = setTimeout(drain, 100);
  }
  function enter({ res, next }) {
    active++;
    const release = () => {
      res.off('finish', release);
      res.off('close', release);
      active--;
      if (pending.length && (active === Math.floor(limit / 3) || !active)) setImmediate(drain);
    };
    res.once('finish', release);
    res.once('close', release);
    next();
  }
  return (req, res, next) => {
    if (!req.url.startsWith('/api/') || req.url.includes('/ticker/stream/') || req.method === 'OPTIONS')
      return next();
    const job = { req, res, next, start: Date.now() };
    if (active < limit && !pending.length) return enter(job);
    if (pending.length >= 12000)
      return res.set('Retry-After', '3').status(503).json({ error: '접수 대기열이 가득 찼어요.' });
    pending.push(job);
    wake();
  };
};
