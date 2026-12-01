import { resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['test/smoke/suite.ts'],
  outfile: 'out/smoke/suite.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  logLevel: 'warning',
});

await runTests({
  extensionDevelopmentPath: resolve('.'),
  extensionTestsPath: resolve('out/smoke/suite.js'),
  launchArgs: ['--disable-extensions'],
});
