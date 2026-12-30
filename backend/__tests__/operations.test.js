const { probe, transition } = require('../scripts/check-operations.cjs');

test('readiness, settlement delays and recovery are checked independently from HTTP status', async () => {
  const fake = (overdue, mode = 'virtual') => async url => {
    if (url.endsWith('.js')) return new Response('const m = 1', {
      status: 206, headers: { 'content-type':'application/javascript' },
    });
    if (url.endsWith('/app')) return new Response('<script src="/_expo/static/js/web/app.js"></script>',
      { headers: { 'content-type': 'text/html' } });
    return Response.json(url.endsWith('/ready')
      ? { ready: true, worker: { ready: true }, overdue } : { status: 'OK', economyMode: mode });
  };
  const ok = transition(null, await probe(fake(0)));
  expect(ok.event).toBe('healthy');
  const bad = transition(ok, await probe(fake(1)));
  expect(bad.event).toBe('incident');
  expect(bad.failed).toEqual(['settlement']);
  const next = transition(bad, await probe(fake(0, 'real_money')));
  expect(next.event).toBe('ongoing');
  expect(next.since).toBe(bad.since);
  expect(next.changed).toBe(true);
  expect(transition(next, next).changed).toBe(false);
  expect(transition(bad, {...ok,time:new Date(Date.parse(bad.time)+3200).toISOString()}).durationMs).toBe(3200);
  const htmlFallback = await probe(url => url.endsWith('.js')
    ? new Response('Not found', {headers:{'content-type':'text/html'}}) : fake(0)(url));
  expect(transition(ok, htmlFallback).failed).toEqual(['web']);
  expect(next.failed).toEqual(['health']);
  expect(transition(next, ok).event).toBe('recovered');
  const offline = await probe(async () => { throw new Error('offline'); });
  expect(offline.ok).toBe(false);
  expect(offline.results.every(r => r.status === null)).toBe(true);
});
