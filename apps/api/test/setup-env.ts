import { config } from 'dotenv';
import { resolve } from 'path';

// override: true, so a stray shell variable can never point tests at dev data
config({ path: resolve(__dirname, '../.env.test'), override: true });

const dbName = new URL(process.env.DATABASE_URL ?? 'postgresql://x/none')
  .pathname;
if (!dbName.endsWith('_test')) {
  throw new Error(
    `Refusing to run tests: database "${dbName}" must end with _test`,
  );
}
