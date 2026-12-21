require('dotenv').config();
const { sequelize, PushReceipt } = require('../src/models');
async function main() {
  // Additive only. No alter/force; existing user balances and withdrawals are untouched.
  await PushReceipt.sync();
  console.log('Push receipt storage is ready.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => sequelize.close());
