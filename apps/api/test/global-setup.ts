import { execSync } from 'child_process';
export default async function () {
  require('./setup-env');
  execSync('bash ../../scripts-reset-db.sh school_saas_test', { stdio: 'inherit' });
  const { migrate } = require('../src/db/migrate');
  await migrate(process.env.DATABASE_OWNER_URL, 'school_app', () => undefined);
}
