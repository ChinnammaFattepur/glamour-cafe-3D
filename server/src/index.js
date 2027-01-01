import 'dotenv/config';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import app from './app.js';
import { connectDatabase } from './config/database.js';
import { safeErrorDetails } from './utils/safeErrorDetails.js';

const port = Number(process.env.POS_TEST_SERVER === '1'
  ? process.env.POS_TEST_PORT || 5001
  : process.env.PORT || 5000);

export { app };
export default app;

export async function startLocalServer() {
  await connectDatabase();
  return app.listen(port, () => {
    const databaseName = process.env.POS_TEST_SERVER === '1' ? 'glamour_cafe_test' : 'glamour_cafe';
    console.log(`Glamour Cafe API connected to ${databaseName} and listening on port ${port}`);
  });
}

const isDirectExecution = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  startLocalServer().catch((error) => {
    console.error('Glamour Cafe API startup failed.', safeErrorDetails(error));
    process.exitCode = 1;
  });
}
