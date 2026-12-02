'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, MessageCircle, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { waLink } from '@/lib/attendance';
import { fmtDateTime } from '@/lib/format';
import { Badge, Button, ErrorNote, Modal } from './ui';

/** Staff dialog: give a parent a one-time code to open the parent portal. */
export function PortalAccessDialog({ guardian, onClose }: { guardian: any; onClose: () => void }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['portal', guardian.id], queryFn: () => api.get(`/guardians/${guardian.id}/portal`) });
  const [invite, setInvite] = useState<any>(null);
  const create = useMutation({ mutationFn: () => api.post(`/guardians/${guardian.id}/portal/invite`), onSuccess: (r) => { setInvite(r); qc.invalidateQueries({ queryKey: ['portal', guardian.id] }); } });
  const disable = useMutation({ mutationFn: () => api.post(`/guardians/${guardian.id}/portal/disable`), onSuccess: () => { toast.success('Portal access turned off'); qc.invalidateQueries({ queryKey: ['portal', guardian.id] }); } });
  const url = typeof window !== 'undefined' ? `${window.location.origin}/parent/login` : '/parent/login';
  const message = invite
    ? `Assalam o Alaikum ${invite.guardianName}. ${invite.schoolName} ka parent portal: ${url}\nSchool code: ${invite.schoolCode}\nMobile: ${invite.phone}\nCode: ${invite.code}\n"First time" par yeh code daal kar apna password banayein. Code ${invite.expiresInDays} din tak chalega.`
    : '';
  const s = status.data;
  return (
    <Modal open onClose={onClose} title={`Parent portal · ${guardian.name}`}
      description="Parents see their children's fees, vouchers, attendance and published results on their phone.">
      <div className="space-y-4 text-sm">
        <ErrorNote message={create.error ? errorMessage(create.error) : disable.error ? errorMessage(disable.error) : null} />
        {s && (
          <p>Status: {!s.enabled ? <Badge tone="cancelled" className="normal-case">No access</Badge> : s.active ? <Badge tone="active" className="normal-case">Active</Badge> : <Badge tone="inactive" className="normal-case">Code sent, not used yet</Badge>}
            {s.lastLoginAt && <span className="ml-2 text-fg-muted">Last opened {fmtDateTime(s.lastLoginAt)}</span>}</p>
        )}
        {invite ? (
          <div className="space-y-3 rounded-xl border border-brand/30 bg-brand/5 p-4">
            <p>Give this to the parent. The code is shown only now.</p>
            <dl className="grid grid-cols-3 gap-2">
              <div><dt className="text-xs text-fg-muted">School code</dt><dd className="font-mono font-semibold">{invite.schoolCode}</dd></div>
              <div><dt className="text-xs text-fg-muted">Mobile</dt><dd className="font-mono">{invite.phone}</dd></div>
              <div><dt className="text-xs text-fg-muted">Code</dt><dd className="font-mono text-lg font-bold tracking-widest" data-testid="portal-code">{invite.code}</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <a href={waLink(invite.phone, message)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border bg-surface px-3 py-1.5 font-medium text-ok hover:bg-ok/5"><MessageCircle className="h-4 w-4" /> Send on WhatsApp</a>
              <Button variant="secondary" size="sm" onClick={() => navigator.clipboard?.writeText(message).then(() => toast.success('Copied'))}><Copy className="h-4 w-4" /> Copy message</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button loading={create.isPending} onClick={() => create.mutate()}><Smartphone className="h-4 w-4" /> {s?.enabled ? 'Send a new code' : 'Give portal access'}</Button>
            {s?.enabled && <Button variant="ghost" className="text-danger" loading={disable.isPending} onClick={() => disable.mutate()}>Turn off access</Button>}
          </div>
        )}
        {s?.enabled && !invite && <p className="text-xs text-fg-muted">A new code replaces the old password and signs the parent out of other phones.</p>}
      </div>
    </Modal>
  );
}
