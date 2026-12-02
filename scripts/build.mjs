import * as esbuild from 'esbuild';

await Promise.all([
  esbuild.build({
    entryPoints: [
      { in: 'src/extension/extension.ts', out: 'extension' },
      { in: 'src/core/regexMatcherWorker.ts', out: 'regexMatcherWorker' },
    ],
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
    logLevel: 'warning',
  }),
  esbuild.build({
    entryPoints: [
      { in: 'src/webview/main.tsx', out: 'webview' },
      { in: 'src/webview/style.css', out: 'webview' },
    ],
    outdir: 'dist',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    loader: { '.ttf': 'file' },
    logLevel: 'warning',
  }),
]);
