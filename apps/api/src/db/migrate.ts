/* Migration runner. Uses the OWNER role; grants the APP role only DML rights.
 * Usage: pnpm db:migrate
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { PERMISSIONS, SYSTEM_ROLES } from '@school/shared';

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
    if ((await client.query(`SELECT to_regclass('student_ledger') IS NOT NULL AS ok`)).rows[0].ok) {
      await client.query(`REVOKE UPDATE, DELETE ON student_ledger FROM ${appRole}`);
    }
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

    // Roll out permissions added after a school was created: each new code is granted ONCE to the
    // system roles that include it, in every school. Later removals by a school are respected.
    const hasRollouts = (await client.query(`SELECT to_regclass('permission_rollouts') IS NOT NULL AS ok`)).rows[0].ok;
    if (hasRollouts) {
      const done = new Set((await client.query('SELECT code FROM permission_rollouts')).rows.map((r) => r.code));
      const pending = Object.keys(PERMISSIONS).filter((c) => !done.has(c));
      if (pending.length) {
        const schools = (await client.query('SELECT id FROM schools')).rows;
        await client.query('BEGIN');
        for (const { id } of schools) {
          await client.query("SELECT set_config('app.school_id', $1, true)", [id]);
          for (const [key, role] of Object.entries(SYSTEM_ROLES)) {
            const codes = pending.filter((c) => (role.permissions as string[]).includes(c));
            if (!codes.length) continue;
            await client.query(
              `INSERT INTO role_permissions (school_id, role_id, permission_code)
               SELECT $1, r.id, unnest($3::text[]) FROM roles r WHERE r.key = $2
               ON CONFLICT DO NOTHING`,
              [id, key, codes],
            );
          }
        }
        await client.query('INSERT INTO permission_rollouts (code) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [pending]);
        await client.query('COMMIT');
        log(`Rolled out ${pending.length} permission(s) to ${schools.length} school(s)`);
      }
      await client.query(`REVOKE INSERT, UPDATE, DELETE ON permission_rollouts FROM ${appRole}`);
    }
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
