/**
 * Global permission catalogue. Roles are bundles of these codes.
 * The database table `permissions` is seeded from this list by migrations/seed.
 */
export const PERMISSIONS = {
  // School setup
  'settings.read': 'View school settings',
  'settings.manage': 'Manage school profile, campuses, academic years, classes, sections, subjects',
  // Users & roles
  'users.read': 'View users',
  'users.manage': 'Create, edit and deactivate users; assign roles',
  'roles.manage': 'Create and edit roles and their permissions',
  // Students
  'students.read': 'View all students and 360° profiles',
  'students.read_assigned': 'View students of assigned sections only',
  'students.write': 'Create and edit students, guardians and documents',
  'students.status': 'Change student status (withdraw, graduate, etc.)',
  'students.promote': 'Promote / transfer students between classes',
  'students.read_fees': 'See fee information inside the student profile',
  // Fees & payments
  'fees.read': 'View fee vouchers, payments and outstanding balances',
  'fees.manage': 'Manage fee settings, fee heads and class fee structures',
  'fees.concession': 'Give or revoke discounts and scholarships',
  'fees.generate': 'Generate monthly fee vouchers, apply late fees, void vouchers',
  'payments.collect': 'Collect fee payments and print receipts',
  'payments.reverse': 'Reverse (cancel) a posted payment',
  // Staff & payroll
  'staff.read': 'View staff profiles (without salary)',
  'staff.manage': 'Add and edit staff, salaries, allowances and advances',
  'payroll.prepare': 'Prepare monthly payroll and view salaries',
  'payroll.approve': 'Approve payroll and mark it paid',
  // Dashboard & audit
  // AI assistant
  'ai.use': 'Ask the AI assistant questions about school data',
  // Parent portal
  'portal.manage': 'Give parents access to the parent portal',
  // Expenses & reports
  'expenses.read': 'View school expenses',
  'expenses.manage': 'Record and void school expenses',
  'reports.finance': 'View financial reports (income, expenses, profit)',
  // Exams & results
  'exams.marks': 'Enter marks for assigned classes',
  'exams.read': 'View results of all classes',
  'exams.manage': 'Manage subjects, exams, grading and publish results',
  // Attendance
  'attendance.mark': 'Mark daily attendance for assigned classes',
  'attendance.read': 'View attendance of all classes and reports',
  'attendance.manage': 'Mark any class, change past attendance and mark staff attendance',
  'dashboard.read': 'View the school dashboard',
  'audit.read': 'View audit logs',
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionCode[];

/** System roles created for every new school. Owner always has every permission. */
export const SYSTEM_ROLES: Record<string, { name: string; permissions: PermissionCode[] }> = {
  owner: { name: 'School Owner', permissions: ALL_PERMISSIONS },
  principal: {
    name: 'Principal',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'roles.manage'),
  },
  accountant: {
    name: 'Accountant',
    permissions: [
      'settings.read',
      'students.read',
      'students.read_fees',
      'dashboard.read',
      'fees.read',
      'fees.concession',
      'fees.generate',
      'payments.collect',
      'staff.read',
      'payroll.prepare',
      'attendance.read',
      'expenses.read',
      'expenses.manage',
      'reports.finance',
      'ai.use',
    ],
  },
  student_manager: {
    name: 'Student Manager',
    permissions: [
      'settings.read',
      'students.read',
      'students.write',
      'students.status',
      'students.promote',
      'dashboard.read',
      'portal.manage',
      'attendance.mark',
      'attendance.read',
      'exams.read',
    ],
  },
  teacher: {
    name: 'Teacher',
    permissions: ['settings.read', 'students.read_assigned', 'dashboard.read', 'attendance.mark', 'exams.marks'],
  },
};
