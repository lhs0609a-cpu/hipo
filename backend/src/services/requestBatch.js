// Coalesce concurrent reads only. No cached user, access or publication state.
function batch(load, limit = 400) {
  let pending = [];
  async function flush() {
    const requests = pending.splice(0, limit);
    if (pending.length) setImmediate(flush);
    if (!requests.length) return;
    try {
      const values = await load(requests.map((x) => x.key));
      if (values.length !== requests.length) throw Error('Incomplete batch');
      requests.forEach(({ resolve, reject }, i) =>
        values[i] instanceof Error ? reject(values[i]) : resolve(values[i]),
      );
    } catch (e) {
      for (const r of requests) r.reject(e);
    }
  }
  return (key) =>
    new Promise((resolve, reject) => {
      if (!pending.length) setTimeout(flush, 5);
      pending.push({ key, resolve, reject });
    });
}
function grouped(load) {
  const active = new Map();
  return (key, fn = load) => {
    if (!active.has(key))
      active.set(
        key,
        Promise.resolve()
          .then(() => fn(key))
          .finally(() => active.delete(key)),
      );
    return active.get(key);
  };
}
function rows(model, field, options = {}) {
  return batch(async (ids) => {
    const found = await model.findAll({
      ...options,
      where: { ...options.where, [field]: [...new Set(ids)] },
    });
    const map = new Map();
    for (const row of found) {
      const key = row[field];
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    }
    return ids.map((id) => map.get(id) || []);
  });
}
module.exports = { batch, grouped, rows };
