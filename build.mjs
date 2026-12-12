// Build the React bundle into public/app.js. Run with `npm run build`.
// Kept as a script so the launcher can build once after npm ci and never needs
// a bundler dev server on the demo machine.
import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');

// The PDF library is large, so it is a separate file that the receipt screen
// loads only when someone presses Download PDF.
const pdfLib = {
  entryPoints: ['node_modules/pdf-lib/cjs/index.js'],
  bundle: true,
  outfile: 'public/pdf-lib.js',
  format: 'iife',
  globalName: 'pdfLib',
  platform: 'browser',
  target: ['chrome110', 'edge110', 'safari16', 'firefox115'],
  minify: !watch,
};

const options = {
  entryPoints: ['src/main.jsx'],
  bundle: true,
  outfile: 'public/app.js',
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'edge110', 'safari16', 'firefox115'],
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
};

if (watch) {
  await build(pdfLib);
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching src/ for changes…');
} else {
  await build(pdfLib);
  await build(options);
}
