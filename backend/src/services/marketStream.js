// Only invalidate browser snapshots. No order, user or message data travels on this channel.
const listeners = new Map();
function publish(id) {
  if (!id) return;
  for (const key of [id, 'all']) for (const ping of listeners.get(key) || []) ping();
}
function stream(req, res) {
  const key = req.params.id;
  if (key !== 'all' && !/^[a-f0-9-]{36}$/i.test(key)) return res.sendStatus(400);
  const set = listeners.get(key) || new Set();
  listeners.set(key, set);
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\ndata: ready\n\n');
  let timer;
  const ping = () => {
    if (!timer)
      timer = setTimeout(
        () => {
          timer = null;
          res.write('data: refresh\n\n');
        },
        key === 'all' ? 1200 : 200,
      );
  };
  set.add(ping);
  const keep = setInterval(() => res.write(': heartbeat\n\n'), 20000);
  res.on('close', () => {
    clearInterval(keep);
    clearTimeout(timer);
    set.delete(ping);
    if (!set.size) listeners.delete(key);
  });
}
module.exports = { publish, stream };
