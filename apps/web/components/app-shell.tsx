'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  CalendarRange,
  ChevronDown,
  BarChart3,
  BookOpenCheck,
  Briefcase,
  CalendarCheck,
  ClipboardCheck,
  Landmark,
  CreditCard,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Receipt,
  ReceiptText,
  School,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  SlidersHorizontal,
  Sun,
  Users,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Me, useCan } from '@/lib/hooks';
import { TakhtiMark } from './logo';
import { Avatar, Badge, cn } from './ui';

type NavItem = { href: string; label: string; icon: ReactNode; perms?: string[]; soon?: boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: '',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" />, perms: ['dashboard.read'] },
      { href: '/assistant', label: 'AI assistant', icon: <Sparkles className="h-4 w-4" />, perms: ['ai.use'] },
    ],
  },
  {
    group: 'Students',
    items: [
      { href: '/students', label: 'All students', icon: <GraduationCap className="h-4 w-4" />, perms: ['students.read', 'students.read_assigned'] },
      { href: '/students/new', label: 'New admission', icon: <UserPlus className="h-4 w-4" />, perms: ['students.write'] },
      { href: '/students/promote', label: 'Promotion', icon: <CalendarRange className="h-4 w-4" />, perms: ['students.promote'] },
    ],
  },
  {
    group: 'Attendance',
    items: [
      { href: '/attendance', label: 'Mark attendance', icon: <CalendarCheck className="h-4 w-4" />, perms: ['attendance.mark', 'attendance.read', 'attendance.manage'] },
      { href: '/attendance/staff', label: 'Staff attendance', icon: <ClipboardCheck className="h-4 w-4" />, perms: ['attendance.manage', 'attendance.read'] },
    ],
  },
  {
    group: 'Exams',
    items: [{ href: '/exams', label: 'Exams & results', icon: <BookOpenCheck className="h-4 w-4" />, perms: ['exams.marks', 'exams.read', 'exams.manage'] }],
  },
  {
    group: 'Fees',
    items: [
      { href: '/fees/collect', label: 'Fee counter', icon: <Wallet className="h-4 w-4" />, perms: ['payments.collect'] },
      { href: '/fees/invoices', label: 'Vouchers', icon: <ReceiptText className="h-4 w-4" />, perms: ['fees.read'] },
      { href: '/fees/bank', label: 'Bank statement', icon: <Landmark className="h-4 w-4" />, perms: ['payments.collect'] },
      { href: '/fees/payments', label: 'Payments', icon: <Banknote className="h-4 w-4" />, perms: ['fees.read', 'payments.collect'] },
      { href: '/fees/setup', label: 'Fee setup', icon: <SlidersHorizontal className="h-4 w-4" />, perms: ['fees.manage', 'fees.read'] },
    ],
  },
  {
    group: 'Accounts',
    items: [
      { href: '/expenses', label: 'Expenses', icon: <Receipt className="h-4 w-4" />, perms: ['expenses.read', 'expenses.manage'] },
      { href: '/reports', label: 'Reports', icon: <BarChart3 className="h-4 w-4" />, perms: ['reports.finance', 'fees.read', 'payments.collect'] },
    ],
  },
  {
    group: 'Staff',
    items: [
      { href: '/staff', label: 'All staff', icon: <Briefcase className="h-4 w-4" />, perms: ['staff.read', 'staff.manage', 'payroll.prepare', 'payroll.approve'] },
      { href: '/payroll', label: 'Payroll', icon: <CreditCard className="h-4 w-4" />, perms: ['payroll.prepare', 'payroll.approve'] },
    ],
  },
  {
    group: 'Administration',
    items: [
      { href: '/settings/school', label: 'School settings', icon: <School className="h-4 w-4" />, perms: ['settings.read', 'settings.manage'] },
      { href: '/settings/users', label: 'Users & roles', icon: <Users className="h-4 w-4" />, perms: ['users.read', 'users.manage'] },
      { href: '/settings/audit', label: 'Audit log', icon: <ShieldCheck className="h-4 w-4" />, perms: ['audit.read'] },
    ],
  },
];

function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);
  return (
    <button
      className="rounded-lg p-2 text-fg-muted hover:bg-muted hover:text-fg"
      aria-label="Toggle dark mode"
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle('dark', next);
        try {
          localStorage.setItem('theme', next ? 'dark' : 'light');
        } catch {}
      }}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function GlobalSearch() {
  const can = useCan();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const enabled = can('students.read', 'students.read_assigned') && debounced.length >= 2;
  const { data, isFetching } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api.get(`/students?q=${encodeURIComponent(debounced)}&pageSize=8`),
    enabled,
  });
  const results: any[] = enabled ? data?.data ?? [] : [];
  const go = (id: string) => {
    setOpen(false);
    setQ('');
    router.push(`/students/${id}`);
  };
  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
      <input
        ref={ref}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
          if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          if (e.key === 'Enter' && results[active]) go(results[active].id);
          if (e.key === 'Escape') ref.current?.blur();
        }}
        placeholder="Search name, Student ID, admission no, 8-A, phone…"
        className="h-9 w-full rounded-lg border bg-muted/60 pl-9 pr-14 text-sm placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand/20"
        aria-label="Search students"
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border bg-surface px-1.5 text-[10px] text-fg-muted sm:block">Ctrl K</kbd>
      {open && debounced.length >= 2 && (
        <div className="absolute left-0 right-0 top-11 z-40 overflow-hidden rounded-xl border bg-surface shadow-xl">
          {isFetching && !results.length ? (
            <p className="px-4 py-3 text-sm text-fg-muted">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-fg-muted">No students match “{debounced}”.</p>
          ) : (
            <ul>
              {results.map((s, i) => (
                <li key={s.id}>
                  <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(s.id)}
                    className={cn('flex w-full items-center gap-3 px-4 py-2.5 text-left', i === active ? 'bg-muted' : 'hover:bg-muted/60')}
                  >
                    <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{s.fullName}</span>
                      <span className="block truncate text-xs text-fg-muted">
                        {s.studentCode} · {s.className ? `${s.className}-${s.sectionName}` : 'Not enrolled'} · {s.guardianName ?? ''}
                      </span>
                    </span>
                    {s.status !== 'active' && <Badge>{s.status}</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function UserMenu({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  const logout = async () => {
    await api.post('/auth/logout').catch(() => undefined);
    qc.clear();
    router.replace('/login');
  };
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} onBlur={() => setTimeout(() => setOpen(false), 150)} className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-muted">
        <Avatar name={me.user.name} size={30} />
        <span className="hidden text-left md:block">
          <span className="block text-sm font-medium leading-tight">{me.user.name}</span>
          <span className="block text-xs leading-tight text-fg-muted">{me.roles.map((r) => r.name).join(', ')}</span>
        </span>
        <ChevronDown className="h-4 w-4 text-fg-muted" />
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-56 overflow-hidden rounded-xl border bg-surface py-1 shadow-xl">
          <div className="border-b px-4 py-2.5">
            <p className="truncate text-sm font-medium">{me.user.email}</p>
            <p className="truncate text-xs text-fg-muted">{me.school.name}</p>
          </div>
          <Link onMouseDown={(e) => e.preventDefault()} href="/settings/security" onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2 text-sm hover:bg-muted">
            <Settings className="h-4 w-4" /> Account & security
          </Link>
          <button onMouseDown={(e) => e.preventDefault()} onClick={logout} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-danger hover:bg-muted">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ me, children }: { me: Me; children: ReactNode }) {
  const path = usePathname();
  const [mobile, setMobile] = useState(false);
  const has = (perms?: string[]) => !perms || perms.some((p) => me.permissions.includes(p));
  useEffect(() => setMobile(false), [path]);

  const isActive = (href: string) =>
    href === '/students' ? path === '/students' || (/^\/students\/[0-9a-f-]{36}/.test(path)) : path === href || path.startsWith(href + '/');

  const nav = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV.map((g) => {
        const items = g.items.filter((i) => i.soon || has(i.perms));
        if (!items.length) return null;
        return (
          <div key={g.group || 'main'}>
            {g.group && <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-fg-muted/80">{g.group}</p>}
            <ul className="space-y-0.5">
              {items.map((i) => (
                <li key={i.label}>
                  {i.soon ? (
                    <span className="flex cursor-default items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-fg-muted/70" title="Coming in a later module">
                      {i.icon}
                      {i.label}
                      <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">Soon</span>
                    </span>
                  ) : (
                    <Link
                      href={i.href}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                        isActive(i.href) ? 'bg-brand-soft text-brand' : 'text-fg-muted hover:bg-muted hover:text-fg',
                      )}
                    >
                      {i.icon}
                      {i.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const brand = (
    <div className="flex h-16 items-center gap-2.5 border-b px-5">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
        <TakhtiMark className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold leading-tight">{me.school.name}</p>
        <p className="truncate text-xs leading-tight text-fg-muted">{me.school.slug}</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64 print:pl-0">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-surface lg:flex print:!hidden">
        {brand}
        {nav}
        <p className="flex items-center gap-1.5 px-5 py-3 text-xs text-fg-muted"><TakhtiMark className="h-3.5 w-3.5 text-brand" /> Powered by Takhti</p>
        {me.school.status === 'trial' && (
          <div className="m-3 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">Trial account</div>
        )}
      </aside>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobile(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-surface shadow-xl">
            <button className="absolute right-3 top-4 rounded p-1 text-fg-muted" onClick={() => setMobile(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
            {brand}
            {nav}
          </aside>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-16 print:hidden items-center gap-3 border-b bg-surface/90 px-4 backdrop-blur lg:px-8">
        <button className="rounded-lg p-2 text-fg-muted hover:bg-muted lg:hidden" onClick={() => setMobile(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
        <GlobalSearch />
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <UserMenu me={me} />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
