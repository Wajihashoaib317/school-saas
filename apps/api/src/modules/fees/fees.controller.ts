import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { FeesService } from './fees.service';
import type { UploadedFile as File } from '../students/students.service';

@Controller()
export class FeesController {
  constructor(private fees: FeesService) {}

  // ---- Setup ----
  @Get('fees/settings')
  @Perm('fees.read', 'fees.manage')
  settings(@Auth() auth: SchoolAuth) {
    return this.fees.settings(auth);
  }

  @Put('fees/settings')
  @Perm('fees.manage')
  saveSettings(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.fees.updateSettings(auth, body);
  }

  @Get('fee-heads')
  @Perm('fees.read', 'fees.manage')
  heads(@Auth() auth: SchoolAuth) {
    return this.fees.listHeads(auth);
  }

  @Post('fee-heads')
  @Perm('fees.manage')
  createHead(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.fees.createHead(auth, body);
  }

  @Put('fee-heads/:id')
  @Perm('fees.manage')
  updateHead(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.fees.updateHead(auth, id, body);
  }

  @Get('fee-structures')
  @Perm('fees.read', 'fees.manage')
  structure(@Auth() auth: SchoolAuth, @Query('academicYearId') academicYearId: string) {
    return this.fees.getStructure(auth, academicYearId);
  }

  @Put('fee-structures')
  @Perm('fees.manage')
  saveStructure(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.fees.saveStructure(auth, body);
  }

  // ---- Concessions ----
  @Get('students/:id/concessions')
  @Perm('fees.read', 'students.read_fees')
  concessions(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.fees.listConcessions(auth, id);
  }

  @Post('students/:id/concessions')
  @Perm('fees.concession')
  addConcession(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.fees.addConcession(auth, id, body);
  }

  @Post('concessions/:id/revoke')
  @Perm('fees.concession')
  @HttpCode(204)
  async revokeConcession(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    await this.fees.revokeConcession(auth, id);
  }

  // ---- Vouchers ----
  @Post('invoices/generate')
  @Perm('fees.generate')
  @HttpCode(200)
  generate(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.fees.generate(auth, body);
  }

  @Post('invoices/late-fees')
  @Perm('fees.generate')
  @HttpCode(200)
  lateFees(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.fees.applyLateFees(auth, body);
  }

  @Post('invoices/opening-balances')
  @Perm('fees.generate')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  openingBalances(@Auth() auth: SchoolAuth, @UploadedFile() file: File, @Query('dryRun') dryRun?: string) {
    return this.fees.importOpeningBalances(auth, file, dryRun !== 'false');
  }

  @Get('invoices')
  @Perm('fees.read')
  invoices(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.fees.listInvoices(auth, q);
  }

  @Get('invoices/print')
  @Perm('fees.read')
  printBatch(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.fees.printBatch(auth, q);
  }

  @Get('invoices/:id')
  @Perm('fees.read')
  invoice(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.fees.getInvoice(auth, id);
  }

  @Post('invoices/:id/void')
  @Perm('fees.generate')
  @HttpCode(200)
  voidInvoice(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.fees.voidInvoice(auth, id, body);
  }

  // ---- Payments ----
  @Post('payments')
  @Perm('payments.collect')
  collect(@Auth() auth: SchoolAuth, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    return this.fees.collect(auth, body, key);
  }

  @Get('payments')
  @Perm('fees.read', 'payments.collect')
  payments(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.fees.listPayments(auth, q);
  }

  @Get('payments/:id')
  @Perm('fees.read', 'payments.collect')
  receipt(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.fees.receipt(auth, id);
  }

  @Post('payments/:id/reverse')
  @Perm('payments.reverse')
  @HttpCode(200)
  reverse(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.fees.reverse(auth, id, body);
  }

  // ---- Student fee profile ----
  @Get('students/:id/fees')
  @Perm('fees.read', 'students.read_fees')
  studentFees(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.fees.studentFees(auth, id);
  }
}
