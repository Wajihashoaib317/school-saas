'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Card, CardHeader, ErrorNote, Input, PageHeader, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

type Result = { dryRun: boolean; total: number; valid: number; errors: { row: number; message: string }[]; imported: number };
const TEMPLATE =
  'full_name,designation,department,gender,phone,email,cnic,joining_date,basic_salary,bank_name,bank_account,address\n' +
  'Sana Iqbal,Teacher,Science,female,03001234567,,35202-1234567-1,2024-04-01,45000,HBL,PK36HABB0000123456789012,Lahore\n';

export default function StaffImportPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const fd = new FormData();
      fd.append('file', file!);
      return api.upload<Result>(`/staff/import?dryRun=${dryRun}`, fd);
    },
    onSuccess: (r) => {
      setResult(r);
      if (!r.dryRun && r.imported) {
        toast.success(`${r.imported} staff imported`);
        qc.invalidateQueries({ queryKey: ['staff'] });
      }
    },
  });
  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;

  return (
    <>
      <PageHeader title="Import staff" description="Upload your existing staff list as CSV (Excel: File → Save As → CSV UTF-8). Rows are checked first; nothing is saved until every row is valid." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Choose file" />
          <div className="space-y-4 p-5">
            <ErrorNote message={run.error ? errorMessage(run.error) : null} />
            <Input type="file" accept=".csv,text/csv" className="py-2" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} aria-label="CSV file" />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!file} loading={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>Check file</Button>
              <Button disabled={!file || !result || !result.dryRun || result.errors.length > 0 || result.valid === 0} loading={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>
                Import {result?.valid ? `${result.valid} staff` : ''}
              </Button>
            </div>
            {result && (
              <div className="space-y-3">
                {result.imported > 0 ? (
                  <div className="flex items-center gap-2 rounded-lg border border-ok/30 bg-ok/5 px-4 py-3 text-sm">
                    <CheckCircle2 className="h-4 w-4 text-ok" /> Imported {result.imported} staff. <Link href="/staff" className="font-medium text-brand underline">View staff</Link>
                  </div>
                ) : (
                  <p className="text-sm">
                    {result.total} rows checked · <span className="font-medium text-ok">{result.valid} valid</span>
                    {result.errors.length > 0 && <> · <span className="font-medium text-danger">{result.errors.length} with problems</span></>}
                  </p>
                )}
                {result.errors.length > 0 && (
                  <div className="max-h-96 overflow-y-auto rounded-lg border">
                    <Table>
                      <thead><tr><Th>Row</Th><Th>Problem</Th></tr></thead>
                      <tbody>{result.errors.map((e, i) => <tr key={i}><Td className="w-16 font-mono">{e.row}</Td><Td className="text-danger">{e.message}</Td></tr>)}</tbody>
                    </Table>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="File format" />
          <div className="space-y-3 p-5 text-sm">
            <a href={templateHref} download="staff-template.csv" className="inline-flex items-center gap-2 font-medium text-brand hover:underline"><Download className="h-4 w-4" /> Download template</a>
            <p className="text-fg-muted">Required columns:</p>
            <ul className="space-y-1 font-mono text-xs">
              {['full_name', 'designation', 'joining_date (YYYY-MM-DD)', 'basic_salary (Rs. per month)'].map((c) => (
                <li key={c} className="flex gap-2"><FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-fg-muted" />{c}</li>
              ))}
            </ul>
            <p className="text-fg-muted">Optional: department, gender, phone, email, cnic, bank_name, bank_account, address. Employee codes (EMP-0001…) are given automatically.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
