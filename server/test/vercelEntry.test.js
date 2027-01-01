import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

test('Express Vercel entry exports the app without starting the local listener', () => {
  const serverRoot = fileURLToPath(new URL('../', import.meta.url));
  const appUrl = pathToFileURL(path.join(serverRoot, 'src', 'app.js')).href;
  const script = `const app = (await import(${JSON.stringify(appUrl)})).default; if (typeof app !== 'function' || typeof app.listen !== 'function') process.exit(2); console.log('express-app-exported');`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: serverRoot,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, MONGODB_URI: '', MONGO_URI: '', MONGO_TEST_URI: '', POS_TEST_SERVER: '' },
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /express-app-exported/);
});
