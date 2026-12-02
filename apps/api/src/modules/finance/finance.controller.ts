import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { FinanceService } from './finance.service';

@Controller()
export class FinanceController {
  constructor(private svc: FinanceService) {}

  @Get('expense-categories')
  @Perm('expenses.read', 'expenses.manage')
  categories(@Auth() auth: SchoolAuth) {
    return this.svc.categories(auth);
  }

  @Post('expense-categories')
  @Perm('expenses.manage')
  addCategory(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.addCategory(auth, body);
  }

  @Get('expenses')
  @Perm('expenses.read', 'expenses.manage')
  list(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.svc.list(auth, q);
  }

  @Post('expenses')
  @Perm('expenses.manage')
  create(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.create(auth, body);
  }

  @Post('expenses/:id/void')
  @Perm('expenses.manage')
  @HttpCode(200)
  void(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.void(auth, id, body);
  }

  @Get('reports/finance')
  @Perm('reports.finance')
  finance(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.svc.financeReport(auth, q);
  }

  @Get('reports/fee-collection')
  @Perm('reports.finance', 'fees.read')
  feeCollection(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.svc.feeCollectionReport(auth, q);
  }

  @Get('reports/defaulters')
  @Perm('fees.read', 'payments.collect')
  defaulters(@Auth() auth: SchoolAuth, @Query() q: Record<string, string>) {
    return this.svc.defaulters(auth, q);
  }
}
