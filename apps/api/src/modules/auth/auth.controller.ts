import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Auth, ClientMeta, Public, SchoolAuth, assertCsrfHeader } from '../../common/auth';
import { AuthService } from './auth.service';
import { clearSchoolCookies, setSchoolCookies, wantsTokenBody } from './cookies';

const LOGIN_LIMIT = { default: { limit: 10, ttl: 15 * 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @ClientMeta() meta: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(body, meta);
    const { accessToken, refreshToken, sessionId, ...profile } = r;
    if (wantsTokenBody(req.headers)) return { ...profile, accessToken, refreshToken };
    setSchoolCookies(res, accessToken, refreshToken);
    return profile;
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() body: any, @ClientMeta() meta: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookieToken = req.cookies?.refresh_token;
    if (cookieToken) assertCsrfHeader(req);
    try {
      const t = await this.auth.refresh(cookieToken ?? body?.refreshToken, meta);
      if (wantsTokenBody(req.headers)) return { accessToken: t.accessToken, refreshToken: t.refreshToken };
      setSchoolCookies(res, t.accessToken, t.refreshToken);
      return { ok: true };
    } catch (e) {
      clearSchoolCookies(res);
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.refresh_token ?? body?.refreshToken);
    clearSchoolCookies(res);
  }

  @Get('me')
  me(@Auth() auth: SchoolAuth) {
    return this.auth.me(auth.schoolId, auth.userId);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('forgot-password')
  @HttpCode(202)
  async forgot(@Body() body: unknown, @ClientMeta() meta: any) {
    await this.auth.forgotPassword(body, meta);
    return { detail: 'If the account exists, a reset link has been sent to its email.' };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('reset-password')
  @HttpCode(204)
  async reset(@Body() body: unknown, @ClientMeta() meta: any) {
    await this.auth.resetPassword(body, meta);
  }

  @Post('change-password')
  @HttpCode(204)
  async change(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    await this.auth.changePassword(auth, body);
  }

  @Post('2fa/setup')
  setup(@Auth() auth: SchoolAuth) {
    return this.auth.setupMfa(auth);
  }

  @Post('2fa/enable')
  @HttpCode(204)
  async enable(@Auth() auth: SchoolAuth, @Body() body: any) {
    await this.auth.enableMfa(auth, body?.code);
  }

  @Post('2fa/disable')
  @HttpCode(204)
  async disable(@Auth() auth: SchoolAuth, @Body() body: any) {
    await this.auth.disableMfa(auth, body?.password);
  }

  @Get('sessions')
  sessions(@Auth() auth: SchoolAuth) {
    return this.auth.listSessions(auth);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revoke(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    await this.auth.revokeSession(auth, id);
  }
}
