import { TakhtiLogo } from './logo';
import { ReactNode } from 'react';

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(480px,560px)]">
      <div className="relative hidden overflow-hidden bg-brand lg:block">
        <div className="absolute inset-0 opacity-[0.12]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '22px 22px' }} />
        <div className="relative flex h-full flex-col justify-between p-12 text-brand-fg">
          <TakhtiLogo size="lg" ink="rgb(var(--brand))" />
          <div className="max-w-md">
            <p className="text-3xl font-semibold leading-tight">Har bachay ki kahani, har rupay ka hisaab.</p>
            <p className="mt-4 text-brand-fg/80">Admissions, 360° student profiles, fees, attendance, exams, payroll and a parent portal — with each school's data kept fully separate.</p>
          </div>
          <p className="text-sm text-brand-fg/70">Takhti — Smart School Management · takhti.online</p>
        </div>
      </div>
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <TakhtiLogo className="mb-8 text-brand lg:hidden" />
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-fg-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-6 text-sm text-fg-muted">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
