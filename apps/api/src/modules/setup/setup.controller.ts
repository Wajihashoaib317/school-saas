import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { SetupService } from './setup.service';

@Controller()
export class SetupController {
  constructor(private setup: SetupService) {}

  @Get('school')
  school(@Auth() auth: SchoolAuth) {
    return this.setup.getSchool(auth);
  }

  @Patch('school')
  @Perm('settings.manage')
  updateSchool(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.setup.updateSchool(auth, body);
  }

  @Get('academic-years')
  @Perm('settings.read', 'settings.manage')
  years(@Auth() auth: SchoolAuth) {
    return this.setup.listYears(auth);
  }

  @Post('academic-years')
  @Perm('settings.manage')
  createYear(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.setup.createYear(auth, body);
  }

  @Post('academic-years/:id/set-current')
  @Perm('settings.manage')
  @HttpCode(200)
  setCurrent(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setCurrentYear(auth, id);
  }

  @Get('classes')
  @Perm('settings.read', 'settings.manage', 'students.read', 'students.read_assigned')
  classes(@Auth() auth: SchoolAuth) {
    return this.setup.listClasses(auth);
  }

  @Post('classes')
  @Perm('settings.manage')
  createClass(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.setup.createClass(auth, body);
  }

  @Put('classes/:id')
  @Perm('settings.manage')
  updateClass(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.setup.updateClass(auth, id, body);
  }

  @Delete('classes/:id')
  @Perm('settings.manage')
  @HttpCode(204)
  async deleteClass(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    await this.setup.deleteClass(auth, id);
  }

  @Post('sections')
  @Perm('settings.manage')
  createSection(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.setup.createSection(auth, body);
  }

  @Put('sections/:id')
  @Perm('settings.manage')
  updateSection(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.setup.updateSection(auth, id, body);
  }

  @Delete('sections/:id')
  @Perm('settings.manage')
  @HttpCode(204)
  async deleteSection(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    await this.setup.deleteSection(auth, id);
  }

  @Get('teacher-assignments')
  @Perm('settings.read', 'settings.manage')
  assignments(@Auth() auth: SchoolAuth) {
    return this.setup.listAssignments(auth);
  }

  @Post('teacher-assignments')
  @Perm('settings.manage')
  assign(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.setup.assignTeacher(auth, body);
  }

  @Post('teacher-assignments/remove')
  @Perm('settings.manage')
  @HttpCode(204)
  async unassign(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    await this.setup.unassignTeacher(auth, body);
  }
}
