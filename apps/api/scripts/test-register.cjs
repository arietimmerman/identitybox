const fs = require('node:fs');
const index = JSON.parse(fs.readFileSync(process.env.IDENTITYBOX_TEST_INDEX, 'utf8'));
require.extensions['.ts'] = (module, filename) => {
  if (!index[filename]) throw new Error(`Test compilation missing: ${filename}`);
  module._compile(fs.readFileSync(index[filename], 'utf8'), filename);
};
