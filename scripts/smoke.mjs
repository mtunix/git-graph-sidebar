import { createServer } from 'node:net';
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

// Key presses go through the DevTools protocol (test/smoke/devtools.ts); extension tests have no API for them.
const devtoolsPort = await new Promise((resolvePort) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolvePort(port));
  });
});

await runTests({
  extensionDevelopmentPath: resolve('.'),
  extensionTestsPath: resolve('out/smoke/suite.js'),
  extensionTestsEnv: { GGS_DEVTOOLS_PORT: String(devtoolsPort) },
  launchArgs: ['--disable-extensions', `--remote-debugging-port=${String(devtoolsPort)}`],
});
