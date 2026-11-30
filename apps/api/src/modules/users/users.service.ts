import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ALL_PERMISSIONS, createUserSchema, updateUserSchema } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth } from '../../common/auth';
import { hashPassword } from '../../common/crypto';
import { badRequest, forbidden, notFound, parse } from '../../common/errors';

const roleSchema = z.object({
  name: z.string().trim().min(2).max(60),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])).max(200),
});

@Injectable()
export class UsersService {
  constructor(private db: DbService) {}

  /** A user may only hand out roles whose permissions they hold themselves. */
  private async assertCanGrantRoles(tx: Tx, auth: SchoolAuth, roleIds: string[]) {
    const rows = await tx.query(
      `SELECT r.id, r.key, COALESCE(array_agg(rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS perms
       FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id WHERE r.id = ANY($1::uuid[]) GROUP BY r.id`,
      [roleIds],
    );
    if (rows.length !== new Set(roleIds).size) throw badRequest('One or more roles do not exist');
    for (const r of rows) {
      if (r.perms.some((p: string) => !auth.permissions.has(p))) throw forbidden('You cannot assign a role with more access than you have');
    }
    return rows;
  }

  list(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT u.id, u.name, u.email, u.phone, u.status, u.mfa_enabled AS "mfaEnabled", u.last_login_at AS "lastLoginAt",
                COALESCE(json_agg(json_build_object('id', r.id, 'name', r.name, 'key', r.key)) FILTER (WHERE r.id IS NOT NULL), '[]') AS roles
         FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN roles r ON r.id = ur.role_id
         GROUP BY u.id ORDER BY u.name`,
      ),
    );
  }

  async create(auth: SchoolAuth, input: unknown) {
    const p = parse(createUserSchema, input);
    const hash = await hashPassword(p.password);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertCanGrantRoles(tx, auth, p.roleIds);
      const u = await tx.one(
        `INSERT INTO users (school_id, name, email, phone, password_hash) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, name, email, phone, status`,
        [auth.schoolId, p.name, p.email, p.phone, hash],
      );
      for (const roleId of p.roleIds) {
        await tx.query('INSERT INTO user_roles (school_id, user_id, role_id) VALUES ($1,$2,$3)', [auth.schoolId, u!.id, roleId]);
      }
      await audit(tx, auth, { action: 'user.create', entity: 'user', entityId: u!.id, after: { ...u, roleIds: p.roleIds } });
      return u;
    });
  }

  async update(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(updateUserSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const before = await tx.one('SELECT id, name, phone, status FROM users WHERE id = $1 FOR UPDATE', [id]);
      if (!before) throw notFound('User');
      if (id === auth.userId && (p.status === 'disabled' || p.roleIds)) throw badRequest('You cannot disable yourself or change your own roles');
      // Protect the last active owner.
      const isOwner = await tx.one(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.key = 'owner'`, [id]);
      if (isOwner) {
        const owners = await tx.one(
          `SELECT count(*)::int AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
           WHERE r.key = 'owner' AND u.status = 'active'`,
        );
        const losingOwner = p.status === 'disabled' || (p.roleIds && !(await tx.one(`SELECT 1 FROM roles WHERE key='owner' AND id = ANY($1::uuid[])`, [p.roleIds])));
        if (losingOwner && owners!.n <= 1) throw badRequest('The school must keep at least one active owner');
        if (!auth.permissions.has('roles.manage')) throw forbidden('Only an owner can change another owner');
      }
      const after = await tx.one(
        `UPDATE users SET name = COALESCE($2, name), phone = CASE WHEN $5 THEN $3 ELSE phone END, status = COALESCE($4, status)
         WHERE id = $1 RETURNING id, name, phone, status`,
        [id, p.name ?? null, p.phone ?? null, p.status ?? null, p.phone !== undefined],
      );
      if (p.roleIds) {
        await this.assertCanGrantRoles(tx, auth, p.roleIds);
        await tx.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
        for (const roleId of p.roleIds) {
          await tx.query('INSERT INTO user_roles (school_id, user_id, role_id) VALUES ($1,$2,$3)', [auth.schoolId, id, roleId]);
        }
      }
      if (p.status === 'disabled' || p.roleIds) {
        if (p.status === 'disabled') await tx.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      }
      await audit(tx, auth, { action: 'user.update', entity: 'user', entityId: id, before, after: { ...after, roleIds: p.roleIds } });
      return after;
    });
  }

  async resetPassword(auth: SchoolAuth, id: string, password: unknown) {
    const { password: pw } = parse(createUserSchema.pick({ password: true }), { password });
    const hash = await hashPassword(pw);
    await this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1 RETURNING id', [id, hash]);
      if (!r) throw notFound('User');
      await tx.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await audit(tx, auth, { action: 'user.password_set_by_admin', entity: 'user', entityId: id });
    });
  }

  // ---------- Roles ----------
  listRoles(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT r.id, r.key, r.name, r.is_system AS "isSystem",
                COALESCE(array_agg(rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions,
                (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id = r.id) AS "userCount"
         FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id GROUP BY r.id ORDER BY r.is_system DESC, r.name`,
      ),
    );
  }

  listPermissions() {
    return this.db.platform((tx) => tx.query('SELECT code, module, description FROM permissions ORDER BY module, code'));
  }

  private assertHoldsAll(auth: SchoolAuth, perms: string[]) {
    const missing = perms.filter((p) => !auth.permissions.has(p));
    if (missing.length) throw forbidden(`You cannot grant permissions you do not have: ${missing.join(', ')}`);
  }

  async createRole(auth: SchoolAuth, input: unknown) {
    const p = parse(roleSchema, input);
    this.assertHoldsAll(auth, p.permissions);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one('INSERT INTO roles (school_id, name) VALUES ($1,$2) RETURNING id, name', [auth.schoolId, p.name]);
      if (p.permissions.length) {
        await tx.query('INSERT INTO role_permissions (school_id, role_id, permission_code) SELECT $1,$2,unnest($3::text[])', [
          auth.schoolId,
          r!.id,
          p.permissions,
        ]);
      }
      await audit(tx, auth, { action: 'role.create', entity: 'role', entityId: r!.id, after: p });
      return { ...r, permissions: p.permissions };
    });
  }

  async updateRole(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(roleSchema, input);
    this.assertHoldsAll(auth, p.permissions);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const role = await tx.one('SELECT id, key, name FROM roles WHERE id = $1 FOR UPDATE', [id]);
      if (!role) throw notFound('Role');
      if (role.key === 'owner') throw badRequest('The Owner role always has every permission');
      const before = await tx.query('SELECT permission_code FROM role_permissions WHERE role_id = $1', [id]);
      await tx.query('UPDATE roles SET name = $2 WHERE id = $1', [id, p.name]);
      await tx.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
      if (p.permissions.length) {
        await tx.query('INSERT INTO role_permissions (school_id, role_id, permission_code) SELECT $1,$2,unnest($3::text[])', [
          auth.schoolId,
          id,
          p.permissions,
        ]);
      }
      await audit(tx, auth, {
        action: 'role.update',
        entity: 'role',
        entityId: id,
        before: { name: role.name, permissions: before.map((b) => b.permission_code) },
        after: p,
      });
      return { id, ...p };
    });
  }

  async deleteRole(auth: SchoolAuth, id: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const role = await tx.one('SELECT is_system, name FROM roles WHERE id = $1', [id]);
      if (!role) throw notFound('Role');
      if (role.is_system) throw badRequest('System roles cannot be deleted');
      const used = await tx.one('SELECT count(*)::int AS n FROM user_roles WHERE role_id = $1', [id]);
      if (used!.n > 0) throw badRequest('Remove this role from all users first');
      await tx.query('DELETE FROM roles WHERE id = $1', [id]);
      await audit(tx, auth, { action: 'role.delete', entity: 'role', entityId: id, before: role });
    });
  }

  auditLog(auth: SchoolAuth, page = 1) {
    const limit = 50;
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT a.id, a.at, a.action, a.entity, a.entity_id AS "entityId", a.actor_type AS "actorType", u.name AS "actorName", a.ip
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.at DESC LIMIT $1 OFFSET $2`,
        [limit, (Math.max(1, page) - 1) * limit],
      ),
    );
  }
}
