const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
fs.mkdirSync('dist', {recursive:true});
execFileSync(compiler, ['/target:winexe','/reference:System.Windows.Forms.dll',
  '/reference:System.ServiceProcess.dll','/out:' + path.resolve('dist', 'MEP-FieldHub-Windows.exe'),
  path.resolve('scripts', 'FieldHub.cs')], {stdio:'inherit'});
// The launcher must run against a provisioned Windows installation.
