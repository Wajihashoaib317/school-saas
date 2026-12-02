import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, Body } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Auth, ClientMeta, Perm, Public, SchoolAuth, assertCsrfHeader } from '../../common/auth';
import { config } from '../../config';
import { PARENT_COOKIE, PortalService } from './portal.service';

const cookieOpts = () => ({ httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'lax' as const, path: '/api/v1/parent' });

/** Staff: give a parent access to the portal. */
@Controller('guardians/:id/portal')
export class PortalAdminController {
  constructor(private svc: PortalService) {}

  @Get()
  @Perm('portal.manage', 'students.write')
  status(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.status(auth, id);
  }

  @Post('invite')
  @Perm('portal.manage')
  @HttpCode(200)
  invite(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.invite(auth, id);
  }

  @Post('disable')
  @Perm('portal.manage')
  @HttpCode(200)
  disable(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.disable(auth, id);
  }
}

/** Parent portal. Uses its own session cookie, separate from staff sign-in. */
@Public()
@Controller('parent')
export class PortalController {
  constructor(private svc: PortalService) {}

  @Post('auth/login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Req() req: Request, @Body() body: unknown, @ClientMeta() meta: any, @Res({ passthrough: true }) res: Response) {
    assertCsrfHeader(req);
    const s = await this.svc.login(body, meta);
    res.cookie(PARENT_COOKIE, s.token, { ...cookieOpts(), maxAge: s.maxAgeMs });
    return req.headers['x-auth-mode'] === 'token' ? { ok: true, token: s.token } : { ok: true };
  }

  @Post('auth/setup')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async setup(@Req() req: Request, @Body() body: unknown, @ClientMeta() meta: any, @Res({ passthrough: true }) res: Response) {
    assertCsrfHeader(req);
    const s = await this.svc.setup(body, meta);
    res.cookie(PARENT_COOKIE, s.token, { ...cookieOpts(), maxAge: s.maxAgeMs });
    return req.headers['x-auth-mode'] === 'token' ? { ok: true, token: s.token } : { ok: true };
  }

  @Post('auth/logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertCsrfHeader(req);
    res.clearCookie(PARENT_COOKIE, cookieOpts());
    try {
      await this.svc.logout(await this.svc.authenticate(req));
    } catch {
      /* already signed out */
    }
    return { ok: true };
  }

  @Get('me')
  async me(@Req() req: Request) {
    return this.svc.me(await this.svc.authenticate(req));
  }

  @Get('children/:id')
  async child(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.child(await this.svc.authenticate(req), id);
  }

  @Get('children/:id/invoices/:invoiceId')
  async invoice(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('invoiceId', ParseUUIDPipe) invoiceId: string) {
    return this.svc.invoice(await this.svc.authenticate(req), id, invoiceId);
  }

  @Get('children/:id/report-cards/:examId')
  async reportCard(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('examId', ParseUUIDPipe) examId: string) {
    return this.svc.reportCard(await this.svc.authenticate(req), id, examId);
  }
}
