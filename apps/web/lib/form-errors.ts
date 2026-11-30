import type { UseFormSetError } from 'react-hook-form';
import { ApiError } from './api';

/** Maps API 422 field errors onto react-hook-form fields; returns a message for anything left over. */
export function applyServerErrors(e: unknown, setError: UseFormSetError<any>): string | null {
  if (e instanceof ApiError && e.errors.length) {
    for (const fe of e.errors) if (fe.path) setError(fe.path as any, { message: fe.message });
    const unmapped = e.errors.filter((x) => !x.path);
    return unmapped.length ? unmapped.map((x) => x.message).join('; ') : 'Please fix the highlighted fields.';
  }
  return e instanceof ApiError ? e.detail || e.title : 'Something went wrong. Please try again.';
}
