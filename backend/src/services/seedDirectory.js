const { PersonPage, PersonMarket, WikiEntry, sequelize } = require('../models');
const { entries, normalize } = require('./personDirectory');
const launch = require('./fanLaunch');
const system = { id: 'e3fab7d1-7a44-43d8-8dee-413dca8f1da7' };
module.exports = async function seed(apply = false) {
  return sequelize.transaction(async (transaction) => {
    const opt = { transaction };
    const pages = await PersonPage.findAll(opt);
    const policies = await WikiEntry.findAll({ ...opt, where: { kind: 'policy' } });
    const pending = [],
      conflicts = [],
      existing = [],
      ids = new Set(),
      codes = new Set();
    for (const e of entries) {
      if (ids.has(e.id) || codes.has(e.info.catalogCode)) throw Error('Duplicate directory key');
      ids.add(e.id);
      codes.add(e.info.catalogCode);
      const found = pages.find((p) => p.id === e.id);
      if (found && found.info.catalogCode === e.info.catalogCode) {
        existing.push(e.id);
        continue;
      }
      if (
        found ||
        pages.some(
          (p) =>
            p.handle === e.handle ||
            p.info.catalogCode === e.info.catalogCode ||
            (!p.info.catalogCode &&
              [e.name, e.info.alias].filter(Boolean).map(normalize).includes(normalize(p.name))),
        ) ||
        (e.wiki && policies.some((p) => p.slug === e.wiki))
      ) {
        conflicts.push(e.info.catalogCode);
        continue;
      }
      pending.push(e);
    }
    if (apply && pending.length) {
      const created = await PersonPage.bulkCreate(
        pending.map(({ id, name, handle, info }) => ({
          id,
          name,
          handle,
          info,
          state: 'active',
          version: 1,
        })),
        { ...opt, validate: true },
      );
      await PersonMarket.bulkCreate(
        created.map((p) => ({ pageId: p.id, since: new Date() })),
        { ...opt, validate: true },
      );
      for (const e of pending.filter((p) => p.wiki))
        await launch.link(e, e.wiki, system, opt, (ok, msg) => {
          if (!ok) throw Error(msg);
        });
    }
    return {
      apply,
      total: entries.length,
      existing: existing.length,
      conflicts,
      planned: pending.length,
      linked: pending.filter((p) => p.wiki).length,
    };
  });
};
