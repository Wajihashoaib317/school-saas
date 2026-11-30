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
  // Dashboard & audit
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
    permissions: ['settings.read', 'students.read', 'students.read_fees', 'dashboard.read'],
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
    ],
  },
  teacher: {
    name: 'Teacher',
    permissions: ['settings.read', 'students.read_assigned', 'dashboard.read'],
  },
};
