import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const clientRoot = fileURLToPath(new URL('../', import.meta.url));
const srcRoot = path.join(clientRoot, 'src');

function collectUnitTests(directory) {
  const tests = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) tests.push(...collectUnitTests(entryPath));
    else if (entry.isFile() && entry.name.endsWith('.test.js')) tests.push(entryPath);
  }
  return tests.sort();
}

const testFiles = collectUnitTests(srcRoot);
if (testFiles.length === 0) {
  console.error('No frontend unit tests were found.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: clientRoot, stdio: 'inherit' });
if (result.error) {
  console.error('Could not start the frontend unit test runner.');
  process.exit(1);
}
process.exit(result.status ?? 1);
