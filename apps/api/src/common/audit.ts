import type { Tx } from '../db/db.service';
import type { SchoolAuth } from './auth';

const REDACT = new Set(['password_hash', 'mfa_secret_enc', 'cnic_enc', 'medical_notes_enc', 'token_hash']);

const clean = (v: unknown) => {
  if (!v || typeof v !== 'object') return v ?? null;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = REDACT.has(k) ? '[redacted]' : val;
  return out;
};

export async function audit(
  tx: Tx,
  auth: Pick<SchoolAuth, 'schoolId' | 'userId' | 'ip' | 'requestId'> | { schoolId: string; userId: null; ip: string | null; requestId?: string },
  entry: { action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown; actorType?: 'user' | 'system' | 'platform' },
) {
  await tx.query(
    `INSERT INTO audit_logs (school_id, actor_id, actor_type, action, entity, entity_id, before, after, ip, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      auth.schoolId,
      auth.userId,
      entry.actorType ?? 'user',
      entry.action,
      entry.entity,
      entry.entityId ?? null,
      entry.before === undefined ? null : JSON.stringify(clean(entry.before)),
      entry.after === undefined ? null : JSON.stringify(clean(entry.after)),
      auth.ip,
      auth.requestId ?? null,
    ],
  );
}

export async function platformAudit(
  tx: Tx,
  actorId: string | null,
  ip: string | null,
  entry: { action: string; entity: string; entityId?: string | null; details?: unknown },
) {
  await tx.query(
    `INSERT INTO platform_audit_logs (actor_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)`,
    [actorId, entry.action, entry.entity, entry.entityId ?? null, entry.details ? JSON.stringify(entry.details) : null, ip],
  );
}
