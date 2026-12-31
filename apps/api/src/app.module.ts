import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { DbService } from './db/db.service';
import { AuthGuard } from './common/auth';
import { ProblemFilter } from './common/errors';
import { MailerService } from './common/mailer.service';
import { StorageService } from './common/storage.service';
import { AuthController } from './modules/auth/auth.controller';
import { AuthService } from './modules/auth/auth.service';
import { PlatformController } from './modules/platform/platform.controller';
import { PlatformService } from './modules/platform/platform.service';
import { UsersController } from './modules/users/users.controller';
import { UsersService } from './modules/users/users.service';
import { SetupController } from './modules/setup/setup.controller';
import { SetupService } from './modules/setup/setup.service';
import { StudentsController } from './modules/students/students.controller';
import { StudentsService } from './modules/students/students.service';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { FeesController } from './modules/fees/fees.controller';
import { FeesService } from './modules/fees/fees.service';
import { StaffController } from './modules/staff/staff.controller';
import { StaffService } from './modules/staff/staff.service';
import { PayrollService } from './modules/staff/payroll.service';
import { BankImportController } from './modules/fees/bank-import.controller';
import { BankImportService } from './modules/fees/bank-import.service';
import { AttendanceController } from './modules/attendance/attendance.controller';
import { AttendanceService } from './modules/attendance/attendance.service';
import { ExamsController } from './modules/exams/exams.controller';
import { ExamsService } from './modules/exams/exams.service';
import { FinanceController } from './modules/finance/finance.controller';
import { FinanceService } from './modules/finance/finance.service';
import { PortalAdminController, PortalController } from './modules/portal/portal.controller';
import { PortalService } from './modules/portal/portal.service';
import { AiController } from './modules/ai/ai.controller';
import { AiService } from './modules/ai/ai.service';
import { HealthController } from './modules/health.controller';

@Global()
@Module({
  imports: [
    // In-memory store for a single instance; use a Redis store when running several API instances.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
  ],
  controllers: [
    HealthController,
    AuthController,
    PlatformController,
    UsersController,
    SetupController,
    StudentsController,
    DashboardController,
    FeesController,
    StaffController,
    BankImportController,
    AttendanceController,
    ExamsController,
    FinanceController,
    PortalAdminController,
    PortalController,
    AiController,
  ],
  providers: [
    DbService,
    MailerService,
    StorageService,
    AuthService,
    PlatformService,
    UsersService,
    SetupService,
    StudentsService,
    FeesService,
    StaffService,
    PayrollService,
    BankImportService,
    AttendanceService,
    ExamsService,
    FinanceService,
    PortalService,
    AiService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
  exports: [DbService, MailerService, PlatformService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: any, res: any, next: () => void) => {
        const incoming = String(req.headers['x-request-id'] ?? '');
        req.requestId = /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', req.requestId);
        next();
      })
      .forRoutes('{*splat}');
  }
}
