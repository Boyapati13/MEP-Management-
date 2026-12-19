// Legacy demo scripts write to the current directory. Never run them on the workspace database.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const cwd = mkdtempSync(join(tmpdir(), 'fieldhub-fixture-'));
try {
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    MEP_DB_PATH: join(cwd, 'mep_pm.db'),
  };
  for (const file of [
    'scripts/init_messages_schema',
    'scripts/seed_bov_st_venera_master',
    'scripts/convert_all_boq_to_tasks',
    'scripts/populate_drawing_svgs',
    'scripts/init_messages_schema',
    'scripts/seed_bov_selections',
    'tests/test_boq_and_drawings_flow',
    'tests/test_messages_hub_flow',
    'tests/test_task_list_boq_flow',
    'tests/test_selections_flow',
  ]) {
    const script = fileURLToPath(new URL('../' + file + '.ts', import.meta.url));
    execFileSync(process.execPath, ['--import', import.meta.resolve('tsx'), script], {
      cwd, env, stdio: 'inherit',
    });
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
