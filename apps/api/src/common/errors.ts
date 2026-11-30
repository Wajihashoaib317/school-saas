import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ZodError, ZodTypeAny, z } from 'zod';

export class AppError extends HttpException {
  constructor(status: number, title: string, detail?: string, extra?: Record<string, unknown>) {
    super({ title, detail, ...extra }, status);
  }
}
export const notFound = (what = 'Resource') => new AppError(404, 'Not found', `${what} not found`);
export const conflict = (detail: string) => new AppError(409, 'Conflict', detail);
export const forbidden = (detail = 'You do not have permission to do this') => new AppError(403, 'Forbidden', detail);
export const badRequest = (detail: string) => new AppError(400, 'Bad request', detail);

/** Validate unknown input with a zod schema; throws a 422 problem response on failure. */
export function parse<S extends ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw r.error;
  return r.data;
}

const PG_UNIQUE_MESSAGES: Record<string, string> = {
  students_school_id_admission_no_key: 'A student with this admission number already exists',
  users_school_id_email_key: 'A user with this email already exists in this school',
  schools_slug_key: 'This school code is already taken',
  enrollments_roll_unique: 'This roll number is already used in the section',
  classes_school_id_campus_id_name_key: 'A class with this name already exists',
  sections_class_id_name_key: 'This section already exists in the class',
  academic_years_school_id_name_key: 'An academic year with this name already exists',
  roles_school_id_name_key: 'A role with this name already exists',
  plans_name_key: 'A plan with this name already exists',
};

/** RFC 9457 problem+json responses for every error. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    let status = 500;
    let body: Record<string, unknown> = { title: 'Internal server error' };

    if (exception instanceof ZodError) {
      status = 422;
      body = {
        title: 'Validation failed',
        errors: exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    } else if (exception instanceof ThrottlerException) {
      status = 429;
      body = { title: 'Too many requests', detail: 'Please wait a moment and try again' };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      body = typeof r === 'string' ? { title: r } : { ...(r as object) };
      if (!body.title) body.title = (body as any).message ?? HttpStatus[status];
      delete (body as any).statusCode;
      if ((body as any).message && !body.detail) {
        body.detail = Array.isArray((body as any).message) ? (body as any).message.join(', ') : (body as any).message;
      }
      delete (body as any).message;
      delete (body as any).error;
    } else if ((exception as any)?.code === '23505') {
      status = 409;
      const c = (exception as any).constraint as string;
      body = { title: 'Conflict', detail: PG_UNIQUE_MESSAGES[c] ?? 'This record already exists' };
    } else if ((exception as any)?.code === '23503') {
      status = 409;
      body = { title: 'Conflict', detail: 'This record is linked to other data and cannot be changed this way' };
    } else if ((exception as any)?.code === '22P02') {
      status = 400;
      body = { title: 'Bad request', detail: 'Invalid identifier' };
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    res
      .status(status)
      .type('application/problem+json')
      .json({ type: 'about:blank', status, ...body, requestId: req?.requestId });
  }
}
