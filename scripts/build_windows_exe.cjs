/**
 * Builds a standalone Windows Desktop Executable (MEP-FieldHub-Windows.exe)
 * Embeds the compiled web assets (dist/) and bundled production server into a
 * single native Windows GUI executable (.exe) using the Windows .NET compiler (csc.exe).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const zlib = require('node:zlib');

const rootDir = process.cwd();
const { version } = require(path.join(rootDir, 'package.json'));
const distDir = path.join(rootDir, 'dist');
const outExe = path.join(distDir, 'MEP-FieldHub-Windows.exe');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Error: dist/index.html not found. Run "npm run build" first.');
  process.exit(1);
}

console.log('1. Bundling self-contained server (dist/server-standalone.cjs)...');
const esbuildBin = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
const bundleRes = spawnSync(
  esbuildBin,
  [
    'server.ts',
    '--bundle',
    '--platform=node',
    '--define:import.meta.url=__filename',
    '--format=cjs',
    '--external:fsevents',
    '--external:vite',
    '--external:@vitejs/*',
    '--external:@tailwindcss/*',
    '--external:lightningcss',
    '--outfile=dist/server-standalone.cjs',
  ],
  { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' }
);

if (bundleRes.status !== 0) {
  throw new Error('Standalone server build failed');
}

// Create a single compressed archive (dist/app-bundle.json.gz) containing dist/ files needed at runtime
console.log('2. Packaging production assets into embedded payload...');
function collectFiles(dir, base = '') {
  const entries = {};
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['server.cjs','MepFieldHubLauncher.cs'].includes(item.name) || item.name.endsWith('.exe') || item.name.endsWith('.map') || item.name === 'app-bundle.gz') continue;
    const fullPath = path.join(dir, item.name);
    const relPath = base ? `${base}/${item.name}` : item.name;
    if (item.isDirectory()) {
      Object.assign(entries, collectFiles(fullPath, relPath));
    } else {
      entries[relPath] = fs.readFileSync(fullPath).toString('base64');
    }
  }
  return entries;
}

// PDF.js resolves canvas at runtime with createRequire. Ship both packages
// beside the extracted server so local mode does not need an npm install.
const nativeCanvas = process.platform === 'win32' ? 'canvas-win32-x64-msvc' : 'canvas-linux-x64-gnu';
const canvasFiles = {};
for (const name of ['canvas', nativeCanvas]) {
  const relative = 'node_modules/@napi-rs/' + name;
  Object.assign(canvasFiles, collectFiles(path.join(rootDir, relative), relative));
}
const backup = require('esbuild').buildSync({entryPoints:['scripts/backup_sqlite.ts'],platform:'node',bundle:true,format:'cjs',write:false});
const payloadMap = {
  'runtime/backup.cjs': Buffer.from(backup.outputFiles[0].contents).toString('base64'),
  ...canvasFiles,
  ...collectFiles(distDir, 'dist'),
  ...collectFiles(path.join(rootDir, 'migrations'), 'migrations'),
};
// Check the extracted payload outside the checkout's node_modules.
const testDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'fieldhub-desktop-'));
try {
  for (const [file, value] of Object.entries(payloadMap)) {
    const dest = path.join(testDir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(value, 'base64'));
  }
  const recovery=spawnSync(process.execPath,[path.join(rootDir,'tests','test_backup_recovery.mjs'),'runtime/backup.cjs'],{cwd:testDir,stdio:'inherit',timeout:60000});
  if(recovery.status!==0) throw Error('Packaged recovery failed');
  const test = spawnSync(process.execPath, [path.join(rootDir, 'tests', 'test_panel_chat.mjs')], {
    cwd: testDir, stdio: 'inherit', timeout: 120000,
    env: { ...process.env, FIELDHUB_DESKTOP_LOCAL: '1', MEP_TEST_SERVER_ARTIFACT: 'dist/server-standalone.cjs' },
  });
  if (test.status !== 0) throw new Error('Extracted desktop server failed checks');
} finally {
  fs.rmSync(testDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
const payloadJson = JSON.stringify({
  version,
  buildTime: new Date().toISOString(),
  files: payloadMap,
});
const payloadGzPath = path.join(distDir, 'app-bundle.gz');
fs.writeFileSync(payloadGzPath, zlib.gzipSync(Buffer.from(payloadJson, 'utf-8')));

if (process.argv.includes('--bundle-only')) process.exit(0);
console.log('3. Compiling native Windows Desktop executable (MEP-FieldHub-Windows.exe)...');
const csSourcePath = path.join(distDir, 'MepFieldHubLauncher.cs');
const csCode = fs.readFileSync(path.join(rootDir,'scripts','FieldHub.cs'),'utf8').replaceAll('__VERSION__',version);
const license = path.join(path.dirname(process.execPath),'LICENSE');
if (!fs.existsSync(license)) throw Error('Use the official Windows Node.js ZIP with its LICENSE file.');
fs.writeFileSync(csSourcePath, csCode, 'utf-8');

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const cscPath = cscCandidates.find(p => fs.existsSync(p));

if (!cscPath) {
  console.error('Error: Windows C# compiler (csc.exe) not found.');
  process.exit(1);
}

const compileRes = spawnSync(
  cscPath,
  [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    `/resource:${process.execPath},node.exe`,
    `/resource:${license},node-LICENSE.txt`,
    '/optimize+',
    `/out:${outExe}`,
    `/resource:${payloadGzPath},app-bundle.gz`,
    '/reference:System.Web.Extensions.dll',
    '/reference:System.Windows.Forms.dll',
    csSourcePath,
  ],
  { cwd: rootDir, stdio: 'inherit' }
);

try {
  fs.unlinkSync(csSourcePath);
  fs.unlinkSync(payloadGzPath);
} catch {}

if (compileRes.status !== 0 || !fs.existsSync(outExe)) {
  console.error('Failed to compile MEP-FieldHub-Windows.exe');
  process.exit(1);
}

const smoke=spawnSync(outExe,['--verify-install'],{timeout:120000,windowsHide:true});
if(smoke.status!==0)throw Error('Windows executable failed first-start check: '+smoke.status+' '+(smoke.error||''));
const sizeMb = (fs.statSync(outExe).size / (1024 * 1024)).toFixed(2);
console.log(`✓ Successfully built dist/MEP-FieldHub-Windows.exe (${sizeMb} MB)`);
