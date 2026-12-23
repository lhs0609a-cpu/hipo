const db = require('../src/models');
require('../src/services/seedDirectory')(process.argv.includes('--apply'))
  .then((result) => console.log(JSON.stringify(result)))
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
