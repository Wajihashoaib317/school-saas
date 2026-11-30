'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Card, CardHeader, ErrorNote, Input, PageHeader, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

type Result = { dryRun: boolean; total: number; valid: number; errors: { row: number; message: string }[]; imported: number };

export default function ImportPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const fd = new FormData();
      fd.append('file', file!);
      return api.upload<Result>(`/students/import?dryRun=${dryRun}`, fd);
    },
    onSuccess: (r) => {
      setResult(r);
      if (!r.dryRun && r.imported) {
        toast.success(`${r.imported} students imported`);
        qc.invalidateQueries({ queryKey: ['students'] });
        qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
    },
  });

  return (
    <>
      <PageHeader title="Import students" description="Upload a CSV file (Excel: File → Save As → CSV UTF-8). Rows are checked first; nothing is saved until every row is valid." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="1. Choose file" />
          <div className="space-y-4 p-5">
            <ErrorNote message={run.error ? errorMessage(run.error) : null} />
            <Input type="file" accept=".csv,text/csv" className="py-2" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!file} loading={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>Check file</Button>
              <Button disabled={!file || !result || !result.dryRun || result.errors.length > 0 || result.valid === 0} loading={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>
                Import {result?.valid ? `${result.valid} students` : ''}
              </Button>
            </div>
            {result && (
              <div className="space-y-3">
                {result.imported > 0 ? (
                  <div className="flex items-center gap-2 rounded-lg border border-ok/30 bg-ok/5 px-4 py-3 text-sm">
                    <CheckCircle2 className="h-4 w-4 text-ok" /> Imported {result.imported} students. <Link href="/students" className="font-medium text-brand underline">View students</Link>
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
                      <tbody>
                        {result.errors.map((e, i) => (
                          <tr key={i}><Td className="w-16 font-mono">{e.row}</Td><Td className="text-danger">{e.message}</Td></tr>
                        ))}
                      </tbody>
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
            <a href="/api/v1/students/import/template" className="inline-flex items-center gap-2 font-medium text-brand hover:underline">
              <Download className="h-4 w-4" /> Download template
            </a>
            <p className="text-fg-muted">Required columns:</p>
            <ul className="space-y-1 font-mono text-xs">
              {['admission_no', 'first_name', 'gender (male/female/other)', 'date_of_birth (YYYY-MM-DD)', 'admission_date (YYYY-MM-DD)', 'class (exact name, e.g. Class 8)', 'section (e.g. A)', 'father_name + father_phone (or mother_ / guardian_)'].map((c) => (
                <li key={c} className="flex gap-2"><FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-fg-muted" />{c}</li>
              ))}
            </ul>
            <p className="text-fg-muted">Optional: last_name, roll_no, blood_group, address, mother_name, mother_phone, guardian_name, guardian_phone, guardian_relationship.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
