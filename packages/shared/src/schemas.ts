import { z } from 'zod';
import { BANK_KEYS } from './banks';

// zod 4 words a missing field as "Invalid input: expected string, received undefined".
// Keep the short "Required" message that forms and the API showed before.
z.config({
  customError: (iss) => {
    if (iss.code === 'invalid_type' && iss.input === undefined) return 'Required';
    // An empty string on a .min(1) text field: zod 4 says "Too small: expected string to have >=1 characters".
    if (iss.code === 'too_small' && iss.origin === 'string' && iss.minimum === 1) return 'Required';
    return undefined;
  },
});

const trimmed = (max: number) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v == null ? null : v));

/** Pakistani mobile/landline-friendly phone: digits, +, spaces, dashes; 7–15 digits. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9\s-]{6,18}$/, 'Enter a valid phone number')
  .transform((v) => v.replace(/[\s-]/g, ''));

const optionalPhone = z
  .union([phoneSchema, z.literal(''), z.null()]).optional()
  .transform((v) => (v ? v : null));

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, '3–40 chars: lowercase letters, digits, hyphens');

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128)
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), 'Use letters and numbers');

// ---------- Auth ----------
export const loginSchema = z.object({
  school: slugSchema,
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
  totp: z.string().regex(/^\d{6}$/).optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const platformLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const forgotPasswordSchema = z.object({
  school: slugSchema,
  email: z.string().trim().toLowerCase().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

// ---------- Platform ----------
export const planFeaturesSchema = z.object({ ai: z.boolean().default(false) });
export const createPlanSchema = z.object({
  name: trimmed(60),
  priceMonthly: z.number().int().min(0),
  priceYearly: z.number().int().min(0),
  maxStudents: z.number().int().positive().nullable(),
  features: planFeaturesSchema.default({ ai: false }),
});

export const createSchoolSchema = z.object({
  name: trimmed(150),
  slug: slugSchema,
  planId: z.string().uuid(),
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  timezone: z.string().default('Asia/Karachi'),
  ownerName: trimmed(120),
  ownerEmail: z.string().trim().toLowerCase().email(),
  ownerPassword: passwordSchema,
});
export type CreateSchoolInput = z.infer<typeof createSchoolSchema>;

export const updatePlanSchema = createPlanSchema.extend({ isActive: z.boolean() });

export const updateSchoolSchema = z.object({
  name: trimmed(150),
  phone: optionalPhone,
  email: z.union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()]).optional().transform((v) => (v ? v : null)),
  address: optionalText(300),
  timezone: z.string().trim().min(3).max(60).default('Asia/Karachi'),
});

export const updateSubscriptionSchema = z
  .object({
    planId: z.string().uuid(),
    billingCycle: z.enum(['monthly', 'yearly']),
    status: z.enum(['trial', 'active', 'past_due', 'cancelled']),
    periodStart: isoDate,
    periodEnd: isoDate,
    note: optionalText(300),
  })
  .refine((v) => v.periodEnd > v.periodStart, { message: 'End date must be after start date', path: ['periodEnd'] });

export const resetOwnerPasswordSchema = z.object({ userId: z.string().uuid(), password: passwordSchema });
export const changeOwnPasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

export const updateSchoolStatusSchema = z.object({
  status: z.enum(['trial', 'active', 'suspended', 'cancelled']),
});

// ---------- Users ----------
export const createUserSchema = z.object({
  name: trimmed(120),
  email: z.string().trim().toLowerCase().email(),
  phone: optionalPhone,
  password: passwordSchema,
  roleIds: z.array(z.string().uuid()).min(1, 'Pick at least one role'),
});
export const updateUserSchema = z.object({
  name: trimmed(120).optional(),
  phone: optionalPhone.optional(),
  status: z.enum(['active', 'disabled']).optional(),
  roleIds: z.array(z.string().uuid()).min(1).optional(),
});

// ---------- School setup ----------
export const academicYearSchema = z
  .object({
    name: trimmed(30),
    startDate: isoDate,
    endDate: isoDate,
    isCurrent: z.boolean().default(false),
  })
  .refine((v) => v.endDate > v.startDate, { message: 'End date must be after start date', path: ['endDate'] });

export const classSchema = z.object({
  name: trimmed(40),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export const sectionSchema = z.object({
  classId: z.string().uuid(),
  name: trimmed(20),
  capacity: z.number().int().positive().max(500).nullable().optional(),
});

export const teacherAssignmentSchema = z.object({
  userId: z.string().uuid(),
  sectionId: z.string().uuid(),
});

// ---------- Students ----------
export const STUDENT_STATUSES = ['active', 'inactive', 'graduated', 'withdrawn'] as const;
export const GENDERS = ['male', 'female', 'other'] as const;
export const RELATIONSHIPS = ['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'] as const;

export const guardianSchema = z.object({
  name: trimmed(120),
  relationship: z.enum(RELATIONSHIPS),
  phone: phoneSchema,
  altPhone: optionalPhone,
  email: z
    .union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()]).optional()
    .transform((v) => (v ? v : null)),
  cnic: z
    .union([z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC format: 12345-1234567-1'), z.literal(''), z.null()]).optional()
    .transform((v) => (v ? v.replace(/-/g, '') : null)),
  occupation: optionalText(100),
  address: optionalText(300),
  isPrimary: z.boolean().default(false),
  isEmergencyContact: z.boolean().default(false),
});
export type GuardianInput = z.infer<typeof guardianSchema>;

export const studentBaseSchema = z.object({
  admissionNo: trimmed(30),
  firstName: trimmed(60),
  lastName: optionalText(60),
  gender: z.enum(GENDERS),
  dateOfBirth: isoDate,
  admissionDate: isoDate,
  bloodGroup: z
    .union([z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), z.literal(''), z.null()]).optional()
    .transform((v) => (v ? v : null)),
  address: optionalText(300),
  previousSchool: optionalText(150),
  medicalNotes: optionalText(1000),
});

export const createStudentSchema = studentBaseSchema
  .extend({
    sectionId: z.string().uuid(),
    rollNo: optionalText(20),
    guardians: z.array(guardianSchema).min(1, 'Add at least one parent/guardian').max(6),
  })
  .refine((v) => v.dateOfBirth < v.admissionDate, {
    message: 'Date of birth must be before admission date',
    path: ['dateOfBirth'],
  });
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = studentBaseSchema.partial();

export const studentStatusSchema = z.object({
  status: z.enum(STUDENT_STATUSES),
  reason: trimmed(300),
  effectiveDate: isoDate,
});

export const studentListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  gender: z.enum(GENDERS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['name', '-name', 'admission_date', '-admission_date', 'code', '-code']).default('name'),
});
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;

export const promoteSchema = z.object({
  studentIds: z.array(z.string().uuid()).min(1).max(500),
  toAcademicYearId: z.string().uuid(),
  toSectionId: z.string().uuid(),
  outcome: z.enum(['promoted', 'repeated']).default('promoted'),
});

export const transferSectionSchema = z.object({
  toSectionId: z.string().uuid(),
  rollNo: optionalText(20),
});

export const noteSchema = z.object({
  type: z.enum(['general', 'discipline', 'medical', 'achievement']),
  body: trimmed(2000),
});

export const DOCUMENT_KINDS = ['b_form', 'birth_certificate', 'previous_result', 'leaving_certificate', 'medical', 'other'] as const;

// ---------- Fees & payments (all amounts are integer paisa) ----------
const paisa = z.number().int().min(0).max(100_000_000_00);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');

export const FEE_FREQUENCIES = ['monthly', 'one_time', 'annual'] as const;
export const PAYMENT_METHODS = ['cash', 'bank', 'cheque', 'jazzcash', 'easypaisa', 'online'] as const;
export const CONCESSION_KINDS = ['discount', 'scholarship', 'sibling', 'staff_child', 'other'] as const;

export const feeSettingsSchema = z.object({
  dueDay: z.number().int().min(1).max(28),
  lateFee: paisa,
  receiptFormat: z.enum(['a4', 'a5', 'thermal']),
  voucherNote: optionalText(300),
  bankKey: z.union([z.enum(BANK_KEYS), z.literal(''), z.null()]).optional().transform((v) => (v ? v : null)),
  bankAccountTitle: optionalText(100).optional(),
  bankAccountNo: optionalText(40).optional(),
});

export const feeHeadSchema = z.object({
  name: trimmed(60),
  frequency: z.enum(FEE_FREQUENCIES),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export const feeStructureSchema = z.object({
  academicYearId: z.string().uuid(),
  items: z
    .array(z.object({ classId: z.string().uuid(), feeHeadId: z.string().uuid(), amount: paisa }))
    .max(2000),
});

export const concessionSchema = z
  .object({
    feeHeadId: z.string().uuid().nullable().optional(),
    kind: z.enum(CONCESSION_KINDS),
    mode: z.enum(['percent', 'fixed']),
    value: z.number().int().positive(), // percent: basis points (1000 = 10%), fixed: paisa
    reason: trimmed(300),
    validFrom: isoDate,
    validTo: isoDate.nullable().optional(),
  })
  .refine((v) => v.mode !== 'percent' || v.value <= 10000, { message: 'Percent cannot exceed 100%', path: ['value'] })
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, { message: 'End date must be after start date', path: ['validTo'] });

export const generateInvoicesSchema = z.object({
  period,
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  studentIds: z.array(z.string().uuid()).max(5000).optional(),
  dueDate: isoDate.optional(),
  dryRun: z.boolean().default(false),
});

export const voidInvoiceSchema = z.object({ reason: trimmed(300) });
export const lateFeeSchema = z.object({ asOf: isoDate });

export const createPaymentSchema = z.object({
  studentId: z.string().uuid(),
  amount: z.number().int().positive().max(100_000_000_00),
  method: z.enum(PAYMENT_METHODS),
  reference: optionalText(100),
  paidOn: isoDate,
  notes: optionalText(300),
  invoiceIds: z.array(z.string().uuid()).max(36).optional(),
});
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;

export const reversePaymentSchema = z.object({ reason: trimmed(300) });

export const invoiceListQuerySchema = z.object({
  period: period.optional(),
  status: z.enum(['unpaid', 'partial', 'paid', 'void', 'open', 'overdue']).optional(),
  classId: z.string().uuid().optional(),
  studentId: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const paymentListQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  status: z.enum(['posted', 'reversed']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

// ---------- Staff & payroll (amounts in paisa) ----------
export const STAFF_STATUSES = ['active', 'on_leave', 'left'] as const;

export const staffSchema = z.object({
  fullName: trimmed(120),
  gender: z.union([z.enum(GENDERS), z.literal(''), z.null()]).optional().transform((v) => (v ? v : null)),
  phone: optionalPhone,
  email: z.union([z.string().trim().toLowerCase().email(), z.literal(''), z.null()]).optional().transform((v) => (v ? v : null)),
  cnic: z
    .union([z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC format: 12345-1234567-1'), z.literal(''), z.null()]).optional()
    .transform((v) => (v ? v.replace(/-/g, '') : null)),
  designation: trimmed(80),
  department: optionalText(80),
  joiningDate: isoDate,
  bankName: optionalText(80),
  bankAccount: z
    .union([z.string().trim().regex(/^[A-Za-z0-9 -]{6,34}$/, 'Enter a valid account number or IBAN'), z.literal(''), z.null()]).optional()
    .transform((v) => (v ? v.replace(/[\s-]/g, '').toUpperCase() : null)),
  address: optionalText(300),
  notes: optionalText(500),
  userId: z.string().uuid().nullable().optional(),
});
export const createStaffSchema = staffSchema.extend({ basic: paisa });
export const updateStaffSchema = staffSchema.partial().extend({
  status: z.enum(STAFF_STATUSES).optional(),
  leavingDate: isoDate.nullable().optional(),
});

export const salaryRevisionSchema = z.object({ basic: paisa, effectiveFrom: isoDate, reason: trimmed(200) });

export const salaryComponentsSchema = z.object({
  components: z
    .array(z.object({ kind: z.enum(['allowance', 'deduction']), name: trimmed(60), amount: z.number().int().positive() }))
    .max(30),
});

export const advanceSchema = z
  .object({ amount: z.number().int().positive(), monthlyRecovery: z.number().int().positive(), issuedOn: isoDate, reason: trimmed(200) })
  .refine((v) => v.monthlyRecovery <= v.amount, { message: 'Monthly recovery cannot be more than the advance', path: ['monthlyRecovery'] });

export const payrollRunSchema = z.object({ period });

export const payslipAdjustSchema = z.object({
  bonus: paisa.optional(),
  extraDeduction: paisa.optional(),
  advanceRecovery: paisa.optional(),
  daysPayable: z.number().int().min(0).max(31).optional(),
  note: optionalText(200),
});

export const markPaidSchema = z.object({ paidOn: isoDate, method: z.enum(['cash', 'bank', 'cheque']) });
export const cancelRunSchema = z.object({ reason: trimmed(200) });

// ---------- Bank statement import ----------
export const bankImportMappingSchema = z
  .object({
    date: z.string().min(1, 'Choose the date column'),
    description: z.string().optional(),
    reference: z.string().optional(),
    credit: z.string().optional(),
    debit: z.string().optional(),
    amount: z.string().optional(),
    type: z.string().optional(),
  })
  .refine((m) => m.credit || m.amount, { message: 'Choose the credit (deposit) or amount column', path: ['credit'] });

export const bankRowAssignSchema = z.object({ studentId: z.string().uuid().nullable() });

// ---------- Attendance ----------
export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'leave'] as const;
export const STAFF_ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'leave', 'half_day'] as const;

export const markAttendanceSchema = z.object({
  date: isoDate,
  entries: z
    .array(z.object({ studentId: z.string().uuid(), status: z.enum(ATTENDANCE_STATUSES), note: optionalText(200) }))
    .min(1)
    .max(300),
});
export const markStaffAttendanceSchema = z.object({
  date: isoDate,
  entries: z
    .array(z.object({ staffId: z.string().uuid(), status: z.enum(STAFF_ATTENDANCE_STATUSES), note: optionalText(200) }))
    .min(1)
    .max(1000),
});
export const holidaySchema = z.object({ date: isoDate, name: trimmed(80) });

// ---------- Exams & results ----------
const marksNum = z.number().min(0).max(1000).multipleOf(0.01);
export const subjectSchema = z.object({ name: trimmed(60), code: optionalText(20), sortOrder: z.number().int().min(0).max(999).default(0), isActive: z.boolean().optional() });
export const classSubjectsSchema = z.object({ subjectIds: z.array(z.string().uuid()).max(30) });
export const gradeScaleSchema = z.object({
  bands: z
    .array(z.object({ grade: trimmed(5), minPercent: z.number().min(0).max(100), remark: optionalText(60) }))
    .min(2)
    .max(15)
    .refine((b) => new Set(b.map((x) => x.grade.toUpperCase())).size === b.length, 'Each grade must be different')
    .refine((b) => b.some((x) => x.minPercent === 0), 'One grade must start at 0% (the lowest grade)'),
});
export const examSchema = z
  .object({ name: trimmed(80), academicYearId: z.string().uuid(), startDate: isoDate.nullable().optional(), endDate: isoDate.nullable().optional() })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { message: 'End date must be after start date', path: ['endDate'] });
export const examClassSchema = z.object({
  subjects: z
    .array(z.object({ subjectId: z.string().uuid(), maxMarks: marksNum.positive(), passMarks: marksNum, examDate: isoDate.nullable().optional() }))
    .max(30)
    .refine((s) => s.every((x) => x.passMarks <= x.maxMarks), 'Pass marks cannot be more than total marks'),
});
export const marksEntrySchema = z.object({
  subjectId: z.string().uuid(),
  entries: z
    .array(z.object({ studentId: z.string().uuid(), marks: marksNum.nullable(), absent: z.boolean().default(false), remarks: optionalText(100) }))
    .min(1)
    .max(300),
});
export const examRemarkSchema = z.object({ studentId: z.string().uuid(), remark: z.string().trim().max(300) });

// ---------- Expenses & reports ----------
export const expenseCategorySchema = z.object({ name: trimmed(60), isActive: z.boolean().optional() });
export const expenseSchema = z.object({
  categoryId: z.string().uuid(),
  spentOn: isoDate,
  amount: z.number().int().positive().max(100_000_000_00),
  paidTo: optionalText(120),
  method: z.enum(PAYMENT_METHODS),
  reference: optionalText(100),
  description: trimmed(300),
});
export const voidExpenseSchema = z.object({ reason: trimmed(300) });
export const dateRangeSchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.to >= v.from, { message: 'End date must be after start date', path: ['to'] });

// ---------- Parent portal ----------
const pkPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^\+?92/, '0'))
  .pipe(z.string().regex(/^03\d{9}$/, 'Enter the mobile number like 03001234567'));
export const parentLoginSchema = z.object({ school: z.string().trim().toLowerCase().min(2).max(60), phone: pkPhone, password: z.string().min(1).max(200) });
export const parentSetupSchema = z.object({
  school: z.string().trim().toLowerCase().min(2).max(60),
  phone: pkPhone,
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'Enter the 8-letter code from the school'),
  password: passwordSchema,
});
export const normalisePkPhone = (v: string) => v.replace(/[\s-]/g, '').replace(/^\+?92/, '0');
