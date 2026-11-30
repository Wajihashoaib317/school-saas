import { z } from 'zod';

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
  .union([phoneSchema, z.literal(''), z.null(), z.undefined()])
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
export const createPlanSchema = z.object({
  name: trimmed(60),
  priceMonthly: z.number().int().min(0),
  priceYearly: z.number().int().min(0),
  maxStudents: z.number().int().positive().nullable(),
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
    .union([z.string().trim().toLowerCase().email(), z.literal(''), z.null(), z.undefined()])
    .transform((v) => (v ? v : null)),
  cnic: z
    .union([z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC format: 12345-1234567-1'), z.literal(''), z.null(), z.undefined()])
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
    .union([z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), z.literal(''), z.null(), z.undefined()])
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
