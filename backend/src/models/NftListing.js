const { DataTypes } = require('sequelize');
module.exports = (sequelize) => {
  const Listing = sequelize.define(
    'NftListing',
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      nftId: { type: DataTypes.UUID, allowNull: false, unique: true },
      sellerId: { type: DataTypes.UUID, allowNull: false },
      price: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'nft_listings', underscored: true },
  );
  Listing.associate = ({ NFT }) =>
    NFT.hasOne(Listing, { as: 'listing', foreignKey: 'nftId', onDelete: 'CASCADE' });
  return Listing;
};
