// Select public attributes explicitly so new account fields stay private by default.
const publicFields = ['id', 'username', 'displayName', 'bio', 'profileImage', 'marketCap',
  'trustLevel', 'trustMultiplier', 'isVerified', 'isCreator', 'category', 'occupation', 'createdAt'];
const ownerFields = [...publicFields, 'email', 'role', 'poBalance', 'balance', 'referralCode',
  'identityVerified', 'twoFactorEnabled', 'biometricEnabled', 'notificationSettings', 'dailyTradeLimit'];
const ownerView = user => Object.fromEntries(ownerFields.map(field => [field, user[field]]));
module.exports = { publicFields, ownerFields, ownerView };
