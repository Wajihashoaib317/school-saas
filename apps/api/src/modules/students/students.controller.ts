import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { StudentsService, UploadedFile as File } from './students.service';

const upload = (maxMb: number) => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: 1 } });
const READ = ['students.read', 'students.read_assigned'];

@Controller('students')
export class StudentsController {
  constructor(private students: StudentsService) {}

  @Get()
  @Perm(...READ)
  list(@Auth() auth: SchoolAuth, @Query() query: Record<string, string>) {
    return this.students.list(auth, query);
  }

  @Post()
  @Perm('students.write')
  create(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.students.create(auth, body);
  }

  @Get('import/template')
  @Perm('students.write')
  template(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="student-import-template.csv"');
    return StudentsService.IMPORT_COLUMNS.join(',') + '\n';
  }

  @Post('import')
  @Perm('students.write')
  @HttpCode(200)
  @UseInterceptors(upload(5))
  import(@Auth() auth: SchoolAuth, @UploadedFile() file: File, @Query('dryRun') dryRun?: string) {
    return this.students.importCsv(auth, file, dryRun !== 'false');
  }

  @Post('promote')
  @Perm('students.promote')
  @HttpCode(200)
  promote(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.students.promote(auth, body);
  }

  @Get(':id')
  @Perm(...READ)
  profile(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.students.profile(auth, id);
  }

  @Patch(':id')
  @Perm('students.write')
  update(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.students.update(auth, id, body);
  }

  @Post(':id/status')
  @Perm('students.status')
  @HttpCode(200)
  status(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.students.changeStatus(auth, id, body);
  }

  @Post(':id/transfer')
  @Perm('students.promote')
  @HttpCode(200)
  transfer(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.students.transfer(auth, id, body);
  }

  @Post(':id/guardians')
  @Perm('students.write')
  addGuardian(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.students.addGuardian(auth, id, body);
  }

  @Put(':id/guardians/:gid')
  @Perm('students.write')
  updateGuardian(
    @Auth() auth: SchoolAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('gid', ParseUUIDPipe) gid: string,
    @Body() body: unknown,
  ) {
    return this.students.updateGuardian(auth, id, gid, body);
  }

  @Delete(':id/guardians/:gid')
  @Perm('students.write')
  @HttpCode(204)
  async removeGuardian(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('gid', ParseUUIDPipe) gid: string) {
    await this.students.removeGuardian(auth, id, gid);
  }

  @Post(':id/photo')
  @Perm('students.write')
  @HttpCode(200)
  @UseInterceptors(upload(5))
  photo(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: File) {
    return this.students.setPhoto(auth, id, file);
  }

  @Get(':id/photo')
  @Perm(...READ)
  async getPhoto(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const stream = await this.students.getPhoto(auth, id);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(stream, { type: 'image/webp' });
  }

  @Post(':id/documents')
  @Perm('students.write')
  @UseInterceptors(upload(10))
  addDocument(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: File, @Body('kind') kind: string) {
    return this.students.addDocument(auth, id, kind, file);
  }

  @Get(':id/documents/:docId')
  @Perm(...READ)
  async document(
    @Auth() auth: SchoolAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const d = await this.students.getDocument(auth, id, docId);
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(d.stream, { type: d.mime, disposition: `attachment; filename="${d.fileName.replace(/"/g, '')}"` });
  }

  @Delete(':id/documents/:docId')
  @Perm('students.write')
  @HttpCode(204)
  async removeDocument(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string) {
    await this.students.removeDocument(auth, id, docId);
  }

  @Post(':id/notes')
  @Perm('students.write', 'students.read_assigned')
  addNote(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.students.addNote(auth, id, body);
  }
}
