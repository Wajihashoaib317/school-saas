/** Banks and wallets a school can receive fees in. `method` is the payment method recorded on receipts. */
export type BankOption = { key: string; name: string; kind: 'bank' | 'islamic' | 'microfinance' | 'wallet' | 'other'; method: 'bank' | 'jazzcash' | 'easypaisa' | 'online' };

export const BANKS: BankOption[] = [
  { key: 'hbl', name: 'HBL (Habib Bank Limited)', kind: 'bank', method: 'bank' },
  { key: 'ubl', name: 'UBL (United Bank Limited)', kind: 'bank', method: 'bank' },
  { key: 'mcb', name: 'MCB Bank', kind: 'bank', method: 'bank' },
  { key: 'abl', name: 'Allied Bank (ABL)', kind: 'bank', method: 'bank' },
  { key: 'nbp', name: 'National Bank of Pakistan (NBP)', kind: 'bank', method: 'bank' },
  { key: 'alfalah', name: 'Bank Alfalah', kind: 'bank', method: 'bank' },
  { key: 'askari', name: 'Askari Bank', kind: 'bank', method: 'bank' },
  { key: 'bahl', name: 'Bank AL Habib', kind: 'bank', method: 'bank' },
  { key: 'hmb', name: 'Habib Metropolitan Bank', kind: 'bank', method: 'bank' },
  { key: 'faysal', name: 'Faysal Bank', kind: 'bank', method: 'bank' },
  { key: 'js', name: 'JS Bank', kind: 'bank', method: 'bank' },
  { key: 'soneri', name: 'Soneri Bank', kind: 'bank', method: 'bank' },
  { key: 'scb', name: 'Standard Chartered Pakistan', kind: 'bank', method: 'bank' },
  { key: 'bop', name: 'The Bank of Punjab (BOP)', kind: 'bank', method: 'bank' },
  { key: 'sindh', name: 'Sindh Bank', kind: 'bank', method: 'bank' },
  { key: 'bok', name: 'The Bank of Khyber', kind: 'bank', method: 'bank' },
  { key: 'fwbl', name: 'First Women Bank', kind: 'bank', method: 'bank' },
  { key: 'ztbl', name: 'Zarai Taraqiati Bank (ZTBL)', kind: 'bank', method: 'bank' },
  { key: 'meezan', name: 'Meezan Bank', kind: 'islamic', method: 'bank' },
  { key: 'bankislami', name: 'BankIslami', kind: 'islamic', method: 'bank' },
  { key: 'dib', name: 'Dubai Islamic Bank Pakistan', kind: 'islamic', method: 'bank' },
  { key: 'albaraka', name: 'Al Baraka Bank', kind: 'islamic', method: 'bank' },
  { key: 'mcbislamic', name: 'MCB Islamic Bank', kind: 'islamic', method: 'bank' },
  { key: 'mmbl', name: 'Mobilink Microfinance Bank', kind: 'microfinance', method: 'bank' },
  { key: 'khushhali', name: 'Khushhali Microfinance Bank', kind: 'microfinance', method: 'bank' },
  { key: 'ubank', name: 'U Microfinance Bank', kind: 'microfinance', method: 'bank' },
  { key: 'hblmfb', name: 'HBL Microfinance Bank', kind: 'microfinance', method: 'bank' },
  { key: 'jazzcash', name: 'JazzCash', kind: 'wallet', method: 'jazzcash' },
  { key: 'easypaisa', name: 'Easypaisa', kind: 'wallet', method: 'easypaisa' },
  { key: 'sadapay', name: 'SadaPay', kind: 'wallet', method: 'online' },
  { key: 'nayapay', name: 'NayaPay', kind: 'wallet', method: 'online' },
  { key: 'other', name: 'Other bank / wallet', kind: 'other', method: 'bank' },
];
export const BANK_KEYS = BANKS.map((b) => b.key) as [string, ...string[]];
export const bankByKey = (key?: string | null) => BANKS.find((b) => b.key === key);

/** Column roles in a statement. Either `credit` (with optional `debit`) or `amount` (+ optional `type` Cr/Dr) must be set. */
export const STATEMENT_ROLES = ['date', 'description', 'reference', 'credit', 'debit', 'amount', 'type'] as const;
export type StatementMapping = Partial<Record<(typeof STATEMENT_ROLES)[number], string>>;
