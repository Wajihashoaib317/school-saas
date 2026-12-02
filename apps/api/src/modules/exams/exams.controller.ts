import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { ExamsService } from './exams.service';

const ANY = ['exams.marks', 'exams.read', 'exams.manage'] as const;

@Controller()
export class ExamsController {
  constructor(private svc: ExamsService) {}

  @Get('subjects')
  @Perm(...ANY)
  subjects(@Auth() auth: SchoolAuth) {
    return this.svc.listSubjects(auth);
  }

  @Post('subjects')
  @Perm('exams.manage')
  createSubject(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.createSubject(auth, body);
  }

  @Put('subjects/:id')
  @Perm('exams.manage')
  updateSubject(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.updateSubject(auth, id, body);
  }

  @Put('classes/:id/subjects')
  @Perm('exams.manage')
  classSubjects(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.saveClassSubjects(auth, id, body);
  }

  @Get('grade-scale')
  @Perm(...ANY)
  grades(@Auth() auth: SchoolAuth) {
    return this.svc.getGradeScale(auth);
  }

  @Put('grade-scale')
  @Perm('exams.manage')
  saveGrades(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.saveGradeScale(auth, body);
  }

  @Get('exams')
  @Perm(...ANY)
  list(@Auth() auth: SchoolAuth) {
    return this.svc.list(auth);
  }

  @Post('exams')
  @Perm('exams.manage')
  create(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.create(auth, body);
  }

  @Get('exams/:id')
  @Perm(...ANY)
  get(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(auth, id);
  }

  @Put('exams/:id')
  @Perm('exams.manage')
  update(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.update(auth, id, body);
  }

  @Put('exams/:id/classes/:classId')
  @Perm('exams.manage')
  saveClass(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('classId', ParseUUIDPipe) classId: string, @Body() body: unknown) {
    return this.svc.saveClass(auth, id, classId, body);
  }

  @Post('exams/:id/publish')
  @Perm('exams.manage')
  @HttpCode(200)
  publish(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setPublished(auth, id, true);
  }

  @Post('exams/:id/unpublish')
  @Perm('exams.manage')
  @HttpCode(200)
  unpublish(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setPublished(auth, id, false);
  }

  @Get('exams/:id/sections/:sectionId')
  @Perm(...ANY)
  sheet(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('sectionId', ParseUUIDPipe) sectionId: string) {
    return this.svc.sectionSheet(auth, id, sectionId);
  }

  @Put('exams/:id/sections/:sectionId/marks')
  @Perm('exams.marks', 'exams.manage')
  marks(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Body() body: unknown) {
    return this.svc.enterMarks(auth, id, sectionId, body);
  }

  @Put('exams/:id/sections/:sectionId/remarks')
  @Perm('exams.marks', 'exams.manage')
  remark(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Body() body: unknown) {
    return this.svc.saveRemark(auth, id, sectionId, body);
  }

  @Get('exams/:id/students/:studentId/report-card')
  @Perm(...ANY)
  reportCard(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Param('studentId', ParseUUIDPipe) studentId: string) {
    return this.svc.reportCard(auth, id, studentId);
  }

  @Get('students/:id/results')
  @Perm(...ANY)
  studentResults(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.student(auth, id);
  }
}
