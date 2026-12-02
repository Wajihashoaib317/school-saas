/** Money is stored as integer paisa. These helpers convert for display and input (whole rupees). */
export const fmtRs = (paisa: number | null | undefined) =>
  `Rs. ${((paisa ?? 0) / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;

export const toPaisa = (rupees: string | number) => {
  const n = Number(String(rupees).replace(/[, ]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

export const toRupees = (paisa: number | null | undefined) => (paisa ?? 0) / 100;

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank deposit',
  cheque: 'Cheque',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  online: 'Online',
};

export const periodLabel = (period: string, kind?: string) => {
  if (kind === 'opening') return 'Previous balance';
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
};

export const currentPeriod = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const FEE_STATUS_TONE: Record<string, string> = { paid: 'active', pending: 'inactive', overdue: 'withdrawn', none: 'cancelled', unpaid: 'withdrawn', partial: 'inactive', void: 'cancelled' };

export const BANK_GROUPS: [string, string][] = [['Banks', 'bank'], ['Islamic banks', 'islamic'], ['Microfinance banks', 'microfinance'], ['Mobile wallets', 'wallet'], ['Other', 'other']];
