const { DataTypes: D } = require('sequelize');
// Sandbox only. Amounts are test units and have no path to PO, payments or withdrawals.
module.exports = (db) =>
  db.define(
    'StudioRecord',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      pageId: { type: D.UUID, allowNull: false },
      userId: { type: D.UUID, allowNull: false },
      kind: { type: D.STRING, allowNull: false },
      state: { type: D.STRING, allowNull: false },
      productId: D.UUID,
      title: D.STRING,
      content: D.TEXT,
      amount: D.INTEGER,
      expiresAt: D.DATE,
      requestId: { type: D.STRING, unique: true },
      reviewerId: D.UUID,
    },
    {
      underscored: true,
      indexes: [{ fields: ['page_id', 'kind', 'state'] }, { fields: ['user_id', 'product_id'] }],
    },
  );
