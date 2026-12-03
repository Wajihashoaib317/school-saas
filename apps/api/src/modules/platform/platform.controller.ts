import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Auth, ClientMeta, PlatformAuth, PlatformOnly, Public, assertCsrfHeader } from '../../common/auth';
import { clearPlatformCookies, setPlatformCookies, wantsTokenBody } from '../auth/cookies';
import { PlatformService } from './platform.service';
import { MailerService } from '../../common/mailer.service';
import { AiService } from '../ai/ai.service';
import { badRequest } from '../../common/errors';

@Controller('platform')
@PlatformOnly()
export class PlatformController {
  constructor(private platform: PlatformService, private mailer: MailerService, private ai: AiService) {}

  @Post('ai/test')
  @HttpCode(200)
  aiTest() {
    return this.ai.selfTest();
  }

  @Get('email')
  emailStatus() {
    return { provider: this.mailer.provider, configured: this.mailer.configured };
  }

  @Post('email/test')
  @HttpCode(200)
  async emailTest(@Body() body: { to?: string }) {
    const to = String(body?.to ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw badRequest('Enter a valid email address');
    if (!this.mailer.configured) throw badRequest('Email is not set up yet. Add EMAIL_PROVIDER, EMAIL_API_KEY and EMAIL_FROM in the server settings.');
    const ok = await this.mailer.send({ to, subject: 'Takhti test email', text: 'This is a test email from Takhti. If you can read this, email is working.' });
    if (!ok) throw badRequest('The email service refused the message. Check the API key and sender address (see server logs).');
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body() body: unknown, @ClientMeta() meta: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens, user } = await this.platform.login(body, meta);
    if (wantsTokenBody(req.headers)) return { user, ...tokens };
    setPlatformCookies(res, tokens.accessToken, tokens.refreshToken);
    return { user };
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(@Body() body: any, @ClientMeta() meta: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookieToken = req.cookies?.platform_refresh;
    if (cookieToken) assertCsrfHeader(req);
    const t = await this.platform.refresh(cookieToken ?? body?.refreshToken, meta);
    if (wantsTokenBody(req.headers)) return t;
    setPlatformCookies(res, t.accessToken, t.refreshToken);
    return { ok: true };
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Body() body: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.platform.logout(req.cookies?.platform_refresh ?? body?.refreshToken);
    clearPlatformCookies(res);
  }

  @Get('me')
  me(@Auth() auth: PlatformAuth) {
    return this.platform.me(auth);
  }

  @Get('plans')
  plans() {
    return this.platform.listPlans();
  }

  @Post('plans')
  createPlan(@Auth() auth: PlatformAuth, @Body() body: unknown) {
    return this.platform.createPlan(auth, body);
  }

  @Put('plans/:id')
  updatePlan(@Auth() auth: PlatformAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.platform.updatePlan(auth, id, body);
  }

  @Put('me/password')
  changePassword(@Auth() auth: PlatformAuth, @Body() body: unknown) {
    return this.platform.changeOwnPassword(auth, body);
  }

  @Get('schools/:id')
  school(@Param('id', ParseUUIDPipe) id: string) {
    return this.platform.getSchool(id);
  }

  @Put('schools/:id')
  updateSchool(@Auth() auth: PlatformAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.platform.updateSchool(auth, id, body);
  }

  @Put('schools/:id/subscription')
  subscription(@Auth() auth: PlatformAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.platform.updateSubscription(auth, id, body);
  }

  @Post('schools/:id/owner-password')
  @HttpCode(200)
  ownerPassword(@Auth() auth: PlatformAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.platform.resetOwnerPassword(auth, id, body);
  }

  @Get('schools')
  schools() {
    return this.platform.listSchools();
  }

  @Post('schools')
  createSchool(@Auth() auth: PlatformAuth, @Body() body: unknown) {
    return this.platform.createSchool(auth, body);
  }

  @Patch('schools/:id/status')
  status(@Auth() auth: PlatformAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.platform.setSchoolStatus(auth, id, body);
  }
}
