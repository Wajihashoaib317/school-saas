import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { BANKS } from '@school/shared';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { BankImportService } from './bank-import.service';
import type { UploadedFile as File } from '../students/students.service';

@Controller('bank-imports')
export class BankImportController {
  constructor(private svc: BankImportService) {}

  @Get('banks')
  @Perm('payments.collect', 'fees.read', 'fees.manage')
  banks() {
    return BANKS;
  }

  @Get()
  @Perm('payments.collect', 'fees.read')
  list(@Auth() auth: SchoolAuth) {
    return this.svc.list(auth);
  }

  @Post()
  @Perm('payments.collect')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  upload(@Auth() auth: SchoolAuth, @UploadedFile() file: File, @Body() body: { bank?: string; mapping?: string }) {
    return this.svc.upload(auth, file, String(body?.bank ?? ''), body?.mapping || undefined);
  }

  @Get(':id')
  @Perm('payments.collect', 'fees.read')
  get(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(auth, id);
  }

  @Put(':id/rows/:rowId')
  @Perm('payments.collect')
  assign(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('rowId', ParseUUIDPipe) rowId: string, @Body() body: unknown) {
    return this.svc.assign(auth, id, rowId, body);
  }

  @Post(':id/rows/:rowId/ignore')
  @Perm('payments.collect')
  @HttpCode(200)
  ignore(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('rowId', ParseUUIDPipe) rowId: string, @Body() body: { ignore?: boolean }) {
    return this.svc.ignore(auth, id, rowId, body?.ignore !== false);
  }

  @Post(':id/post')
  @Perm('payments.collect')
  @HttpCode(200)
  post(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: { rowIds?: string[] }) {
    const ids = Array.isArray(body?.rowIds) ? body.rowIds.filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 5000) : undefined;
    return this.svc.post(auth, id, ids);
  }
}
