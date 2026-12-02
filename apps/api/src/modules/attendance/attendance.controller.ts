import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { AttendanceService } from './attendance.service';

@Controller()
export class AttendanceController {
  constructor(private svc: AttendanceService) {}

  @Get('attendance')
  @Perm('attendance.mark', 'attendance.read', 'attendance.manage')
  overview(@Auth() auth: SchoolAuth, @Query('date') date?: string) {
    return this.svc.overview(auth, date);
  }

  @Get('attendance/sections/:id')
  @Perm('attendance.mark', 'attendance.read', 'attendance.manage')
  section(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Query('date') date?: string) {
    return this.svc.section(auth, id, date);
  }

  @Put('attendance/sections/:id')
  @Perm('attendance.mark', 'attendance.manage')
  mark(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.mark(auth, id, body);
  }

  @Get('attendance/sections/:id/report')
  @Perm('attendance.mark', 'attendance.read', 'attendance.manage')
  report(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Query('month') month: string) {
    return this.svc.report(auth, id, month);
  }

  @Get('students/:id/attendance')
  @Perm('attendance.mark', 'attendance.read', 'attendance.manage')
  student(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Query('month') month?: string) {
    return this.svc.student(auth, id, month);
  }

  @Get('attendance/staff')
  @Perm('attendance.read', 'attendance.manage')
  staff(@Auth() auth: SchoolAuth, @Query('date') date?: string) {
    return this.svc.staffDay(auth, date);
  }

  @Put('attendance/staff')
  @Perm('attendance.manage')
  markStaff(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.markStaff(auth, body);
  }

  @Get('attendance/staff/report')
  @Perm('attendance.read', 'attendance.manage', 'payroll.prepare')
  staffReport(@Auth() auth: SchoolAuth, @Query('month') month: string) {
    return this.svc.staffReport(auth, month);
  }

  @Get('holidays')
  @Perm('attendance.mark', 'attendance.read', 'attendance.manage')
  holidays(@Auth() auth: SchoolAuth) {
    return this.svc.listHolidays(auth);
  }

  @Post('holidays')
  @Perm('attendance.manage')
  @HttpCode(201)
  addHoliday(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.addHoliday(auth, body);
  }

  @Delete('holidays/:date')
  @Perm('attendance.manage')
  removeHoliday(@Auth() auth: SchoolAuth, @Param('date') date: string) {
    return this.svc.removeHoliday(auth, date);
  }
}
