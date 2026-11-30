/* Migration runner. Uses the OWNER role; grants the APP role only DML rights.
 * Usage: pnpm db:migrate
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { PERMISSIONS } from '@school/shared';

export async function migrate(ownerUrl: string, appRole: string, log = console.log) {
  if (!/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error('Invalid DATABASE_APP_ROLE');
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const dir = join(__dirname, '../../../../db/migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      log(`Applying ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }

    // Least-privilege grants for the application role.
    await client.query(`GRANT USAGE ON SCHEMA public TO ${appRole}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRole}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRole}`);
    // Audit logs are append-only for the app; migration history is read-only.
    await client.query(`REVOKE UPDATE, DELETE ON audit_logs, platform_audit_logs FROM ${appRole}`);
    await client.query(`REVOKE INSERT, UPDATE, DELETE ON schema_migrations, permissions FROM ${appRole}`);

    // Sync the permission catalogue and give every system Owner role all permissions.
    for (const [code, description] of Object.entries(PERMISSIONS)) {
      await client.query(
        `INSERT INTO permissions (code, module, description) VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description, module = EXCLUDED.module`,
        [code, code.split('.')[0], description],
      );
    }
    await client.query(`DELETE FROM permissions WHERE NOT (code = ANY($1::text[]))`, [Object.keys(PERMISSIONS)]);
    log('Migrations complete');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('DATABASE_OWNER_URL is required for migrations');
  migrate(url, process.env.DATABASE_APP_ROLE || 'school_app').catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
