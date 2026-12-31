import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const serverRoot = fileURLToPath(new URL('../', import.meta.url));
const testRoot = path.join(serverRoot, 'test');
const excludedIntegrationTest = 'posMongo.integration.test.js';

function collectUnitTests(directory) {
  const tests = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) tests.push(...collectUnitTests(entryPath));
    else if (entry.isFile() && entry.name.endsWith('.test.js') && entry.name !== excludedIntegrationTest) tests.push(entryPath);
  }
  return tests.sort();
}

const testFiles = collectUnitTests(testRoot);
if (testFiles.length === 0) {
  console.error('No database-independent backend tests were found.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: serverRoot, stdio: 'inherit' });
if (result.error) {
  console.error('Could not start the database-independent backend test runner.');
  process.exit(1);
}
process.exit(result.status ?? 1);
