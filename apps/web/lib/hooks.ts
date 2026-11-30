'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type Me = {
  user: { id: string; name: string; email: string; phone: string | null; mfaEnabled: boolean };
  school: { id: string; name: string; slug: string; status: string; currency: string };
  roles: { id: string; key: string | null; name: string }[];
  permissions: string[];
};

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me'), staleTime: 60_000 });
}

export function useCan() {
  const { data } = useMe();
  return (...perms: string[]) => !!data && perms.some((p) => data.permissions.includes(p));
}

export type ClassRow = {
  id: string;
  name: string;
  sortOrder: number;
  sections: { id: string; name: string; capacity: number | null; studentCount: number; classTeacherId: string | null }[];
};
export function useClasses() {
  return useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassRow[]>('/classes') });
}

export type Year = { id: string; name: string; startDate: string; endDate: string; isCurrent: boolean };
export function useYears(enabled = true) {
  return useQuery({ queryKey: ['years'], queryFn: () => api.get<Year[]>('/academic-years'), enabled });
}

/** Flattened "Class 8 - A" options for selects. */
export function sectionOptions(classes: ClassRow[] | undefined) {
  return (classes ?? []).flatMap((c) =>
    c.sections.map((s) => ({ value: s.id, label: `${c.name} - ${s.name}`, classId: c.id, full: !!s.capacity && s.studentCount >= s.capacity })),
  );
}
