import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { StaffService } from './staff.service';
import { PayrollService } from './payroll.service';
import type { UploadedFile as File } from '../students/students.service';

@Controller()
export class StaffController {
  constructor(private staff: StaffService, private payroll: PayrollService) {}

  // ---- Staff ----
  @Get('staff')
  @Perm('staff.read', 'staff.manage', 'payroll.prepare', 'payroll.approve')
  list(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.staff.list(auth, q);
  }

  @Post('staff')
  @Perm('staff.manage')
  create(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.staff.create(auth, body);
  }

  @Post('staff/import')
  @Perm('staff.manage')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  import(@Auth() auth: SchoolAuth, @UploadedFile() file: File, @Query('dryRun') dryRun?: string) {
    return this.staff.importCsv(auth, file, dryRun !== 'false');
  }

  @Get('staff/:id')
  @Perm('staff.read', 'staff.manage', 'payroll.prepare', 'payroll.approve')
  get(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.get(auth, id);
  }

  @Put('staff/:id')
  @Perm('staff.manage')
  update(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.staff.update(auth, id, body);
  }

  @Post('staff/:id/salary')
  @Perm('staff.manage')
  @HttpCode(200)
  salary(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.staff.reviseSalary(auth, id, body);
  }

  @Put('staff/:id/components')
  @Perm('staff.manage')
  components(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.staff.saveComponents(auth, id, body);
  }

  @Post('staff/:id/advances')
  @Perm('staff.manage')
  advance(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.staff.addAdvance(auth, id, body);
  }

  // ---- Payroll ----
  @Get('payroll-runs')
  @Perm('payroll.prepare', 'payroll.approve')
  runs(@Auth() auth: SchoolAuth) {
    return this.payroll.list(auth);
  }

  @Post('payroll-runs')
  @Perm('payroll.prepare')
  prepare(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.payroll.prepare(auth, body);
  }

  @Get('payroll-runs/:id')
  @Perm('payroll.prepare', 'payroll.approve')
  run(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.get(auth, id);
  }

  @Post('payroll-runs/:id/refresh')
  @Perm('payroll.prepare')
  @HttpCode(200)
  refresh(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.refresh(auth, id);
  }

  @Put('payroll-runs/:id/payslips/:slipId')
  @Perm('payroll.prepare')
  adjust(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('slipId', ParseUUIDPipe) slipId: string, @Body() body: unknown) {
    return this.payroll.adjust(auth, id, slipId, body);
  }

  @Post('payroll-runs/:id/approve')
  @Perm('payroll.approve')
  @HttpCode(200)
  approve(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.approve(auth, id);
  }

  @Post('payroll-runs/:id/paid')
  @Perm('payroll.approve')
  @HttpCode(200)
  paid(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.payroll.markPaid(auth, id, body);
  }

  @Post('payroll-runs/:id/cancel')
  @Perm('payroll.prepare', 'payroll.approve')
  @HttpCode(200)
  cancel(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.payroll.cancel(auth, id, body);
  }

  @Get('payslips/:id')
  @Perm('payroll.prepare', 'payroll.approve')
  payslip(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.payslip(auth, id);
  }
}
