import dotenv from 'dotenv';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { integrationOptInStatus } from '../src/test/posMongoIntegrationGuard.js';

const serverRoot = fileURLToPath(new URL('../', import.meta.url));

if (process.env.GLAMOUR_POS_MONGO_INTEGRATION !== '1') {
  console.error('MongoDB integration test refused: set GLAMOUR_POS_MONGO_INTEGRATION=1 to explicitly opt in.');
  process.exit(1);
}

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
const refusalReason = integrationOptInStatus(process.env);
if (refusalReason) {
  console.error(`MongoDB integration test refused: ${refusalReason}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', 'test/posMongo.integration.test.js'], {
  cwd: serverRoot,
  env: process.env,
  stdio: 'inherit',
});
if (result.error) {
  console.error('Could not start the TEST MongoDB integration test.');
  process.exit(1);
}
process.exit(result.status ?? 1);
