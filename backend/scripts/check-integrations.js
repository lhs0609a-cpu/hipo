require('dotenv').config();
const status = require('../src/services/integrationStatus')();
console.log(JSON.stringify(status, null, 2));
if (!status.configured) process.exitCode = 1;
