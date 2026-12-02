export const ATT = {
  present: { label: 'Present', short: 'P', cls: 'bg-ok/15 text-ok border-ok/40' },
  absent: { label: 'Absent', short: 'A', cls: 'bg-danger/15 text-danger border-danger/40' },
  late: { label: 'Late', short: 'L', cls: 'bg-warn/15 text-warn border-warn/40' },
  leave: { label: 'Leave', short: 'Lv', cls: 'bg-brand/10 text-brand border-brand/40' },
  half_day: { label: 'Half day', short: 'H', cls: 'bg-warn/10 text-warn border-warn/30' },
} as Record<string, { label: string; short: string; cls: string }>;

/** 03001234567 → 923001234567 for wa.me links (Pakistan numbers). */
export const waNumber = (phone?: string | null) => {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.startsWith('92')) return d;
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d.length === 10 ? `92${d}` : d;
};

export const waLink = (phone: string | null | undefined, text: string) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

export const shiftDate = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
