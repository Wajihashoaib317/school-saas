export const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const fmtDateTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const age = (dob?: string | null) => {
  if (!dob) return null;
  const d = new Date(`${dob}T00:00:00`);
  const n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

export const titleCase = (s?: string | null) => (s ? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');

/** Today's date in the user's local time zone (not UTC), as YYYY-MM-DD. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const ACTION_LABELS: Record<string, string> = {
  'student.create': 'Admitted',
  'student.update': 'Profile updated',
  'student.status': 'Status changed',
  'student.transfer': 'Section changed',
  'student.promoted': 'Promoted',
  'student.repeated': 'Repeated year',
  'student.photo': 'Photo updated',
  'student.guardian_add': 'Guardian added',
  'student.guardian_remove': 'Guardian removed',
  'student.document_add': 'Document uploaded',
  'student.document_remove': 'Document removed',
  'student.note_add': 'Note added',
  'staff.create': 'Staff added',
  'staff.update': 'Staff updated',
  'staff.import': 'Staff imported',
  'staff.salary_revise': 'Salary changed',
  'staff.components': 'Allowances / deductions changed',
  'staff.advance': 'Advance given',
  'payroll.prepare': 'Payroll prepared',
  'payroll.refresh': 'Payroll recalculated',
  'payroll.adjust': 'Payslip adjusted',
  'payroll.approve': 'Payroll approved',
  'payroll.paid': 'Payroll marked paid',
  'payroll.cancel': 'Payroll cancelled',
  'bank.import': 'Bank statement uploaded',
  'bank.assign': 'Bank deposit matched by hand',
  'bank.post': 'Bank deposits added as payments',
  'attendance.mark': 'Attendance marked',
  'attendance.update': 'Attendance changed',
  'attendance.staff': 'Staff attendance marked',
  'holiday.add': 'Holiday added',
  'holiday.remove': 'Holiday removed',
  'subject.create': 'Subject added',
  'subject.update': 'Subject changed',
  'subject.class': 'Class subjects changed',
  'grades.save': 'Grading scale changed',
  'exam.create': 'Exam created',
  'exam.update': 'Exam changed',
  'exam.class': 'Exam subjects changed',
  'exam.publish': 'Results published',
  'exam.unpublish': 'Results unpublished',
  'marks.enter': 'Marks entered',
  'expense.create': 'Expense added',
  'expense.void': 'Expense cancelled',
  'expense.category': 'Expense category added',
  'portal.invite': 'Parent portal code sent',
  'portal.disable': 'Parent portal access turned off',
  'portal.activated': 'Parent opened the portal',
  'ai.chat': 'AI assistant question',
};
