export type FieldError = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public title: string,
    public detail?: string,
    public errors: FieldError[] = [],
    public body: any = {},
  ) {
    super(detail || title);
  }
}

type Audience = 'school' | 'platform' | 'parent';
const refreshPath = (a: Audience) => (a === 'platform' ? '/api/v1/platform/auth/refresh' : '/api/v1/auth/refresh');
const loginPage = (a: Audience) => (a === 'platform' ? '/platform/login' : a === 'parent' ? '/parent/login' : '/login');

let refreshing: Promise<boolean> | null = null;
async function tryRefresh(a: Audience) {
  refreshing ??= fetch(refreshPath(a), {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

export async function apiFetch<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; form?: FormData; audience?: Audience; noRedirect?: boolean } = {},
): Promise<T> {
  const audience = opts.audience ?? (path.startsWith('/platform') ? 'platform' : path.startsWith('/parent') ? 'parent' : 'school');
  const doFetch = () =>
    fetch(`/api/v1${path}`, {
      method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'),
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });

  let res = await doFetch();
  if (res.status === 401 && audience !== 'parent' && !path.includes('/auth/')) {
    if (await tryRefresh(audience)) res = await doFetch();
  }
  if (res.status === 204) return undefined as T;
  const isJson = (res.headers.get('content-type') ?? '').includes('json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && !opts.noRedirect && typeof window !== 'undefined' && !path.includes('/auth/login') && !path.includes('/auth/setup')) {
      window.location.href = `${loginPage(audience)}?next=${encodeURIComponent(window.location.pathname)}`;
    }
    throw new ApiError(res.status, data?.title ?? 'Error', data?.detail, data?.errors ?? [], data);
  }
  return data as T;
}

export const api = {
  get: <T = any>(p: string) => apiFetch<T>(p),
  post: <T = any>(p: string, body?: unknown) => apiFetch<T>(p, { method: 'POST', body: body ?? {} }),
  put: <T = any>(p: string, body: unknown) => apiFetch<T>(p, { method: 'PUT', body }),
  patch: <T = any>(p: string, body: unknown) => apiFetch<T>(p, { method: 'PATCH', body }),
  del: <T = any>(p: string) => apiFetch<T>(p, { method: 'DELETE' }),
  upload: <T = any>(p: string, form: FormData) => apiFetch<T>(p, { method: 'POST', form }),
};

export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? e.detail || e.errors[0]?.message || e.title : 'Something went wrong. Please try again.';
