import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { UsersService } from './users.service';

@Controller()
export class UsersController {
  constructor(private users: UsersService) {}

  @Get('users')
  @Perm('users.read', 'users.manage')
  list(@Auth() auth: SchoolAuth) {
    return this.users.list(auth);
  }

  @Post('users')
  @Perm('users.manage')
  create(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.users.create(auth, body);
  }

  @Patch('users/:id')
  @Perm('users.manage')
  update(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.users.update(auth, id, body);
  }

  @Post('users/:id/password')
  @Perm('users.manage')
  @HttpCode(204)
  async setPassword(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    await this.users.resetPassword(auth, id, body?.password);
  }

  @Get('roles')
  @Perm('users.read', 'users.manage', 'roles.manage')
  roles(@Auth() auth: SchoolAuth) {
    return this.users.listRoles(auth);
  }

  @Get('permissions')
  @Perm('roles.manage', 'users.manage')
  permissions() {
    return this.users.listPermissions();
  }

  @Post('roles')
  @Perm('roles.manage')
  createRole(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.users.createRole(auth, body);
  }

  @Put('roles/:id')
  @Perm('roles.manage')
  updateRole(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.users.updateRole(auth, id, body);
  }

  @Delete('roles/:id')
  @Perm('roles.manage')
  @HttpCode(204)
  async deleteRole(@Auth() auth: SchoolAuth, @Param('id', ParseUUIDPipe) id: string) {
    await this.users.deleteRole(auth, id);
  }

  @Get('audit-logs')
  @Perm('audit.read')
  audit(@Auth() auth: SchoolAuth, @Query('page') page?: string) {
    return this.users.auditLog(auth, Number(page) || 1);
  }
}
