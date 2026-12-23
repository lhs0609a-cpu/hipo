let pending;
export function rememberPerson(id) {
  pending = { id, until: Date.now() + 900000 };
  if (typeof window !== 'undefined' && window.sessionStorage)
    window.sessionStorage.setItem('hipo.resume', JSON.stringify(pending));
}
export function takePerson() {
  let p = pending;
  pending = null;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      p = p || JSON.parse(window.sessionStorage.getItem('hipo.resume'));
    } catch {}
    window.sessionStorage.removeItem('hipo.resume');
  }
  return p?.until > Date.now() && /^[a-f0-9-]{36}$/i.test(p.id) ? p.id : null;
}
