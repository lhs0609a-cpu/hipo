require('dotenv').config();
const { sequelize } = require('../src/models');
require('../src/jobs/integrationScheduler').runOnce()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
