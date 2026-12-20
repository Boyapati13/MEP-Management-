const fs = require('node:fs');
const dir = 'client-build';
fs.rmSync(dir, {recursive:true, force:true});
fs.cpSync('clients/android',dir,{recursive:true});
