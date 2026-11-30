/* Create (or reset) a Super Admin account.
 * Usage: pnpm create-super-admin --email admin@example.com --name "Platform Admin" --password '<strong password>'
 */
import { Client } from 'pg';
import { passwordSchema } from '@school/shared';
import { config } from '../config';
import { hashPassword } from '../common/crypto';

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg('email')?.toLowerCase();
  const name = arg('name') ?? 'Platform Admin';
  const password = arg('password');
  if (!email || !password) throw new Error('--email and --password are required');
  const pw = passwordSchema.safeParse(password);
  if (!pw.success) throw new Error(pw.error.issues[0].message);
  const db = new Client({ connectionString: config.DATABASE_URL });
  await db.connect();
  await db.query(
    `INSERT INTO platform_users (name, email, password_hash) VALUES ($1,$2,$3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, status = 'active', failed_logins = 0, locked_until = NULL`,
    [name, email, await hashPassword(password)],
  );
  await db.end();
  console.log(`Super Admin ready: ${email}`);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
