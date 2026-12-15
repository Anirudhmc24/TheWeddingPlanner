// Regenerates apps/web/src/types/database.ts from the Supabase schema.
//   node scripts/gen-db-types.mjs --local    (supabase start running; needs Docker)
//   node scripts/gen-db-types.mjs --remote   (linked project, see `supabase link`)
// Writes the file only if generation succeeds, so a failed run never clobbers it.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = process.argv[2];
if (target !== '--local' && target !== '--remote') {
  console.error('usage: node scripts/gen-db-types.mjs --local|--remote');
  process.exit(2);
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web', 'src', 'types', 'database.ts');
const res = spawnSync('npx', ['supabase', 'gen', 'types', 'typescript', target, '--schema', 'public'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
});

if (res.status !== 0 || !res.stdout.startsWith('export type Json')) {
  console.error(res.stderr || res.stdout || 'supabase gen types failed');
  process.exit(1);
}
writeFileSync(out, res.stdout);
console.log(`wrote ${out} (${res.stdout.split('\n').length} lines)`);
