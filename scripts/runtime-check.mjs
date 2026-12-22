import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const dir = '.wrangler/runtime-check'
mkdirSync(dir, { recursive: true })
const cfg = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
writeFileSync(
  dir + '/wrangler.json',
  JSON.stringify({
    name: 'teamup-transport',
    main: 'test.js',
    no_bundle: true,
    compatibility_date: cfg.compatibility_date,
    compatibility_flags: cfg.compatibility_flags ?? [],
  }),
)
buildSync({
  entryPoints: ['tests/worker-runtime.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: dir + '/test.js',
})
execFileSync(createRequire(import.meta.url)('workerd').default, ['test', dir + '/wrangler.json'], {
  stdio: 'inherit',
})
