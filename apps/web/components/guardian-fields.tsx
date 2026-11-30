'use client';
import { FieldErrors, UseFormRegister } from 'react-hook-form';
import { RELATIONSHIPS } from '@school/shared';

type Relationship = (typeof RELATIONSHIPS)[number];
import { Field, Input, Select } from './ui';

/** Guardian inputs; `prefix` is '' for a standalone guardian form or 'guardians.0.' inside the admission form. */
export function GuardianFields({ register, errors, prefix = '' }: { register: UseFormRegister<any>; errors: any; prefix?: string }) {
  const e = (k: string) => errors?.[k]?.message as string | undefined;
  const r = (k: string) => register(`${prefix}${k}`);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Full name" required error={e('name')}>
        <Input {...r('name')} invalid={!!e('name')} />
      </Field>
      <Field label="Relationship" required error={e('relationship')}>
        <Select {...r('relationship')}>
          {RELATIONSHIPS.map((x) => (
            <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>
          ))}
        </Select>
      </Field>
      <Field label="Mobile phone" required error={e('phone')} hint="Used for reminders later">
        <Input inputMode="tel" placeholder="03xx-xxxxxxx" {...r('phone')} invalid={!!e('phone')} />
      </Field>
      <Field label="Alternate phone" error={e('altPhone')}>
        <Input inputMode="tel" {...r('altPhone')} />
      </Field>
      <Field label="Email" error={e('email')}>
        <Input type="email" {...r('email')} />
      </Field>
      <Field label="CNIC" error={e('cnic')} hint="Stored encrypted">
        <Input placeholder="12345-1234567-1" {...r('cnic')} />
      </Field>
      <Field label="Occupation" error={e('occupation')}>
        <Input {...r('occupation')} />
      </Field>
      <Field label="Address" error={e('address')} className="sm:col-span-2">
        <Input {...r('address')} />
      </Field>
      <div className="flex flex-wrap items-center gap-5 sm:col-span-2 lg:col-span-3">
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" {...r('isPrimary')} /> Primary contact
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" {...r('isEmergencyContact')} /> Emergency contact
        </label>
      </div>
    </div>
  );
}

export const emptyGuardian = (relationship: Relationship = 'father') => ({
  name: '',
  relationship,
  phone: '',
  altPhone: '',
  email: '',
  cnic: '',
  occupation: '',
  address: '',
  isPrimary: false,
  isEmergencyContact: false,
});

export type { FieldErrors };
