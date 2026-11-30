import type { Response } from 'express';
import { config } from '../../config';

const base = () => ({ httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'lax' as const });

export function setSchoolCookies(res: Response, access: string, refresh: string) {
  res.cookie('access_token', access, { ...base(), path: '/', maxAge: config.ACCESS_TOKEN_TTL_SECONDS * 1000 });
  res.cookie('refresh_token', refresh, {
    ...base(),
    path: '/api/v1/auth',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400_000,
  });
}
export function clearSchoolCookies(res: Response) {
  res.clearCookie('access_token', { ...base(), path: '/' });
  res.clearCookie('refresh_token', { ...base(), path: '/api/v1/auth' });
}

export function setPlatformCookies(res: Response, access: string, refresh: string) {
  res.cookie('platform_access', access, { ...base(), path: '/', maxAge: config.ACCESS_TOKEN_TTL_SECONDS * 1000 });
  res.cookie('platform_refresh', refresh, {
    ...base(),
    path: '/api/v1/platform/auth',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400_000,
  });
}
export function clearPlatformCookies(res: Response) {
  res.clearCookie('platform_access', { ...base(), path: '/' });
  res.clearCookie('platform_refresh', { ...base(), path: '/api/v1/platform/auth' });
}

/** Clients that cannot use cookies (mobile apps) ask for tokens in the body with this header. */
export const wantsTokenBody = (headers: Record<string, unknown>) => headers['x-auth-mode'] === 'token';
