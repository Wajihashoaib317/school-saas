import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { jwtVerify, SignJWT } from 'jose';
import type { Request } from 'express';
import { config } from '../config';
import { DbService } from '../db/db.service';
import { AppError, forbidden } from './errors';

const secret = new TextEncoder().encode(config.JWT_SECRET);
const ISSUER = 'school-saas';

export type SchoolAuth = {
  kind: 'school';
  userId: string;
  schoolId: string;
  schoolSlug: string;
  sessionId: string;
  name: string;
  email: string;
  permissions: Set<string>;
  ip: string | null;
  requestId: string;
};
export type PlatformAuth = {
  kind: 'platform';
  platformUserId: string;
  sessionId: string;
  ip: string | null;
  requestId: string;
};
export type AuthContext = SchoolAuth | PlatformAuth;

type AccessClaims =
  | { typ: 'school'; sub: string; sch: string; slug: string; sid: string }
  | { typ: 'platform'; sub: string; sid: string };

export async function signAccessToken(claims: AccessClaims) {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setAudience(claims.typ)
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

async function verifyAccessToken(token: string, audience: 'school' | 'platform'): Promise<AccessClaims> {
  const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, audience, algorithms: ['HS256'] });
  return payload as unknown as AccessClaims;
}

// ---- Route metadata ----
export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const AUDIENCE = 'audience';
/** Routes default to school users; platform (Super Admin) routes opt in. */
export const PlatformOnly = () => SetMetadata(AUDIENCE, 'platform');
export const PERMS = 'perms';
/** User needs at least one of these permissions. */
export const Perm = (...codes: string[]) => SetMetadata(PERMS, codes);

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().auth);
export const ClientMeta = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest();
  return { ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), requestId: req.requestId };
});

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Cookie-authenticated writes must carry a custom header, which a cross-site form cannot set (CSRF defence). */
export function assertCsrfHeader(req: Request) {
  if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
    throw new AppError(403, 'Forbidden', 'Missing X-Requested-With header');
  }
}

export function hostSubdomain(req: Request): string | null {
  if (!config.TENANT_BASE_DOMAIN) return null;
  const host = String(req.headers.host ?? '').split(':')[0].toLowerCase();
  const suffix = '.' + config.TENANT_BASE_DOMAIN;
  if (!host.endsWith(suffix)) return null;
  const sub = host.slice(0, -suffix.length);
  return sub && !sub.includes('.') ? sub : null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: DbService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<Request & { auth?: AuthContext; requestId: string }>();
    const audience = this.reflector.getAllAndOverride<'platform'>(AUDIENCE, targets) ?? 'school';
    const header = req.headers.authorization;
    let token: string | undefined;
    let fromCookie = false;
    if (header?.startsWith('Bearer ')) token = header.slice(7);
    else {
      token = req.cookies?.[audience === 'platform' ? 'platform_access' : 'access_token'];
      fromCookie = !!token;
    }
    if (!token) throw new AppError(401, 'Unauthorized', 'Please sign in');
    if (fromCookie && MUTATING.has(req.method)) assertCsrfHeader(req);

    let claims: AccessClaims;
    try {
      claims = await verifyAccessToken(token, audience);
    } catch {
      throw new AppError(401, 'Unauthorized', 'Session expired, please sign in again');
    }

    if (claims.typ === 'platform') {
      const row = await this.db.platform((tx) =>
        tx.one(
          `SELECT u.status, s.revoked_at FROM platform_users u
           JOIN platform_sessions s ON s.id = $2 AND s.platform_user_id = u.id
           WHERE u.id = $1`,
          [claims.sub, claims.sid],
        ),
      );
      if (!row || row.status !== 'active' || row.revoked_at) throw new AppError(401, 'Unauthorized', 'Session ended');
      req.auth = { kind: 'platform', platformUserId: claims.sub, sessionId: claims.sid, ip: req.ip ?? null, requestId: req.requestId };
      return true;
    }

    // Tenant user: subdomain (if used) must match the token's school.
    const sub = hostSubdomain(req);
    if (sub && sub !== claims.slug) throw forbidden('This session belongs to a different school');

    const row = await this.db.tenant(claims.sch, (tx) =>
      tx.one(
        `SELECT u.status, u.name, u.email, sc.status AS school_status, s.revoked_at,
                COALESCE(array_agg(DISTINCT rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS perms
         FROM users u
         JOIN schools sc ON sc.id = u.school_id
         JOIN sessions s ON s.id = $2 AND s.user_id = u.id
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN role_permissions rp ON rp.role_id = ur.role_id
         WHERE u.id = $1
         GROUP BY u.id, sc.status, s.revoked_at`,
        [claims.sub, claims.sid],
      ),
    );
    if (!row || row.status !== 'active' || row.revoked_at) throw new AppError(401, 'Unauthorized', 'Session ended');
    if (row.school_status === 'suspended' || row.school_status === 'cancelled') {
      throw new AppError(403, 'School suspended', 'This school account is not active. Contact support.');
    }
    const auth: SchoolAuth = {
      kind: 'school',
      userId: claims.sub,
      schoolId: claims.sch,
      schoolSlug: claims.slug,
      sessionId: claims.sid,
      name: row.name,
      email: row.email,
      permissions: new Set(row.perms),
      ip: req.ip ?? null,
      requestId: req.requestId,
    };
    req.auth = auth;

    const needed = this.reflector.getAllAndOverride<string[]>(PERMS, targets);
    if (needed?.length && !needed.some((p) => auth.permissions.has(p))) throw forbidden();
    return true;
  }
}

export const can = (auth: SchoolAuth, perm: string) => auth.permissions.has(perm);
