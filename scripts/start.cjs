// Node.js 22 supports loadEnvFile; keep secret values out of console output.
const fs = require('node:fs');
if (fs.existsSync('.env')) process.loadEnvFile('.env');
require('../index.js');
