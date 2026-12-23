const { Op } = require('sequelize');
const { PersonReview, WikiEntry, PersonEntry } = require('../models');
const day = 86400000;
// Only reviewers and authors trading in the same market near approval. A match requires manual review.
module.exports = async function signals() {
  const recent = { state: 'approved', updatedAt: { [Op.gte]: new Date(Date.now() - 2 * day) } };
  const options = {
    order: [
      ['updatedAt', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: 100,
    attributes: ['id', 'updatedAt', 'authorId', 'reviewerId'],
  };
  const pages = await PersonReview.findAll({
    ...options,
    attributes: [...options.attributes, 'pageId'],
    where: { ...recent, kind: ['edit', 'event'] },
  });
  const wiki = await WikiEntry.findAll({
    ...options,
    attributes: [...options.attributes, 'slug'],
    where: { ...recent, kind: 'edit' },
  });
  const links = await WikiEntry.findAll({ where: { kind: 'policy', slug: wiki.map((w) => w.slug) } });
  const linked = new Map(links.map((w) => [w.slug, w.data.pageId]));
  const rows = [...pages, ...wiki]
    .map((r) => ({
      reviewId: r.id,
      pageId: r.pageId || linked.get(r.slug) || r.slug,
      approvedAt: r.updatedAt,
      author: r.authorId,
      reviewer: r.reviewerId,
    }))
    .filter((r) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(r.pageId));
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.author, r.reviewer]).filter(Boolean))];
  const trades = await PersonEntry.findAll({
    where: {
      kind: ['buy', 'issue'],
      pageId: rows.map((r) => r.pageId),
      createdAt: { [Op.gte]: new Date(Date.now() - 3 * day) },
      [Op.or]: [{ userId: ids }, { sellerId: ids }],
    },
    attributes: ['pageId', 'userId', 'sellerId', 'createdAt'],
  });
  const result = [];
  for (const row of rows) {
    for (const role of ['author', 'reviewer']) {
      if (!row[role]) continue;
      const count = trades.filter(
        (t) =>
          t.pageId === row.pageId &&
          Math.abs(t.createdAt - row.approvedAt) <= day &&
          (t.userId === row[role] || t.sellerId === row[role]),
      ).length;
      if (count)
        result.push({ reviewId: row.reviewId, pageId: row.pageId, role, count, approvedAt: row.approvedAt });
    }
  }
  return result;
};
