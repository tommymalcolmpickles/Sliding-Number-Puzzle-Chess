// Checks devvit.json the way the Devvit CLI does before playtest/upload: the schema
// (parseAppConfig from @devvit/shared-types, the CLI's own function) and, with --built,
// that every entrypoint and the server bundle exist in the build output.
// Usage: node tools/check-config.mjs [--built]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAppConfig } from '@devvit/shared-types/schemas/config-file.v1.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let config;
try {
  config = parseAppConfig(readFileSync(path.join(root, 'devvit.json'), 'utf8'), false);
} catch (error) {
  console.error('devvit.json is not valid:\n' + error.message);
  process.exit(1);
}
console.log(`devvit.json is valid against the schema (app "${config.name}").`);

if (process.argv.includes('--built')) {
  const missing = [];
  for (const [name, entrypoint] of Object.entries(config.post?.entrypoints ?? {})) {
    const file = path.resolve(root, config.post.dir, entrypoint.entry);
    if (!existsSync(file)) missing.push(`post entrypoint "${name}": ${path.relative(root, file)}`);
  }
  if (config.server) {
    const file = path.resolve(root, config.server.dir, config.server.entry);
    if (!existsSync(file)) missing.push(`server: ${path.relative(root, file)}`);
  }
  if (missing.length) {
    console.error('Missing from the build (run npm run build):\n  ' + missing.join('\n  '));
    process.exit(1);
  }
  console.log('Every entrypoint and the server bundle exist.');
}
