const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
let pending;
export function rememberPerson(id, intent) {
  pending = { id, intent, until: Date.now() + 900000 };
  try { window.sessionStorage.setItem('hipo.resume', JSON.stringify(pending)); } catch {}
}
export function takePerson() {
  let p = pending;
  pending = null;
  try {
    const raw = window.sessionStorage.getItem('hipo.resume');
    window.sessionStorage.removeItem('hipo.resume');
    p = p || JSON.parse(raw);
  } catch {}
  if (!Number.isFinite(p?.until) || p.until <= Date.now() || !uuid.test(p.id)) return null;
  return { pageId: p.id, resume: p.intent || { kind: 'visit' } };
}

export function confirmation(intent, detail) {
  const { fans, page, daily } = detail;
  if (intent?.kind === 'interest' && fans && !fans.following)
    return { label: '관심 등록', path: '/fans', body: { kind: 'interest', enabled: true } };
  if (intent?.kind === 'invite' && fans && !fans.requested && !page.verified)
    return { label: '공식 참여 요청', path: '/fans', body: { kind: 'invite', enabled: true } };
  const today = daily?.today;
  if (intent?.kind === 'daily' && today && today.choice === null &&
      today.date === intent.date && Number.isInteger(intent.choice) && today.options[intent.choice])
    return { label: today.question + ' · ' + today.options[intent.choice], path: '/daily',
      body: { date: today.date, choice: intent.choice } };
  return null;
}

export function writeReturn(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/write?')) return '/write';
  const params = new URLSearchParams(raw.slice(7));
  const edit = params.get('edit');
  if (uuid.test(edit)) return '/write?edit=' + edit;
  const name = params.get('name')?.trim().slice(0, 80);
  return name ? '/write?' + new URLSearchParams({ name }) : '/write';
}

export function fanReturn(raw) {
  if (!raw?.startsWith('/?home=')) return '/?home=feed';
  const input = new URLSearchParams(raw.slice(2));
  const home = input.get('home');
  if (!['feed','holders','play','pick','inbox','room','rank','lab','creator','visit'].includes(home))
    return '/?home=feed';
  const out = new URLSearchParams({ home });
  const key = { creator: 'personId', holders: 'personId', visit: 'room', pick: 'candidate' }[home];
  if (key && uuid.test(input.get(key))) out.set(key, input.get(key));
  if (home === 'play') {
    const game = input.get('game');
    if (['cup','quiz','taste'].includes(game)) out.set('game', game);
    const ids = input.get('ids')?.split(',');
    if (ids?.length <= 8 && ids.every(id => uuid.test(id))) out.set('ids', ids.join(','));
    const topic = input.get('topic');
    if (topic && topic.length <= 64) out.set('topic', topic);
  }
  return '/?' + out.toString();
}
