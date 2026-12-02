import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { detectMapping, extractCredits, parseAmount, parseDate, readSheet } from '../src/modules/fees/statement-parser';
import { bootApp, createSchool, loginToken } from './helpers';

const RS = (r: number) => r * 100;

describe('Statement parser', () => {
  it('reads Pakistani date formats (day first)', () => {
    expect(parseDate('05/12/2026')).toBe('2026-12-05');
    expect(parseDate('5-12-26')).toBe('2026-12-05');
    expect(parseDate('05-Dec-2026')).toBe('2026-12-05');
    expect(parseDate('05 DEC 2026 10:31')).toBe('2026-12-05');
    expect(parseDate('Dec 5, 2026')).toBe('2026-12-05');
    expect(parseDate('2026-12-05T09:00')).toBe('2026-12-05');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('Opening balance')).toBeNull();
  });

  it('reads amounts with commas, Rs/PKR, CR/DR and brackets', () => {
    expect(parseAmount('12,500.00')).toBe(1250000);
    expect(parseAmount('PKR 4,500')).toBe(450000);
    expect(parseAmount('Rs. 300')).toBe(30000);
    expect(parseAmount('2,000.00 CR')).toBe(200000);
    expect(parseAmount('2,000.00 DR')).toBe(-200000);
    expect(parseAmount('(750)')).toBe(-75000);
    expect(parseAmount('-')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('finds the table under account details and detects the columns', async () => {
    const csv = [
      'Account Statement,,,,,',
      'Account Title: AL-NOOR PUBLIC SCHOOL,,,,,',
      'Period: 01-Dec-2026 to 31-Dec-2026,,,,,',
      ',,,,,',
      'Transaction Date,Value Date,Narration,Cheque No,Debit,Credit,Balance',
      '01-Dec-2026,01-Dec-2026,IBFT FROM ALI STU-000001,,,"4,500.00","104,500.00"',
      '02-Dec-2026,02-Dec-2026,ELECTRICITY BILL,,"12,000.00",,"92,500.00"',
    ].join('\n');
    const sheet = await readSheet(Buffer.from(csv), 'statement.csv');
    expect(sheet.headers).toContain('Narration');
    const m = detectMapping(sheet.headers);
    expect(m).toMatchObject({ date: 'Transaction Date', description: 'Narration', reference: 'Cheque No', debit: 'Debit', credit: 'Credit' });
    const { txns, debits } = extractCredits(sheet, m);
    expect(txns).toEqual([{ rowNo: 1, date: '2026-12-01', description: 'IBFT FROM ALI STU-000001', reference: null, amount: 450000 }]);
    expect(debits).toBe(1);
  });

  it('handles a single Amount column with a Cr/Dr type (wallet style) and Excel files', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Txns');
    ws.addRow(['Date', 'Transaction ID', 'Details', 'Type', 'Amount']);
    ws.addRow([new Date(Date.UTC(2026, 11, 3)), 'T123', 'Received from 03001234567 INV-12', 'Cr', 3000]);
    ws.addRow([new Date(Date.UTC(2026, 11, 3)), 'T124', 'Sent', 'Dr', 500]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const sheet = await readSheet(buf, 'wallet.xlsx');
    const m = detectMapping(sheet.headers);
    expect(m).toMatchObject({ date: 'Date', amount: 'Amount', type: 'Type', reference: 'Transaction ID', description: 'Details' });
    const { txns } = extractCredits(sheet, m);
    expect(txns).toHaveLength(1);
    expect(txns[0]).toMatchObject({ date: '2026-12-03', amount: 300000, reference: 'T123' });
  });

  it('refuses PDFs and old .xls with a clear message', async () => {
    await expect(readSheet(Buffer.from('%PDF-1.4'), 's.pdf')).rejects.toThrow(/Excel or CSV/);
    await expect(readSheet(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), 's.xls')).rejects.toThrow(/xlsx/);
  });
});

describe('Bank statement import', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  let A: Record<string, string>;
  let B: Record<string, string>;
  let teacher: Record<string, string>;
  const st: Record<string, any> = {};
  let importId: string;
  let invoiceNo: string;

  const upload = (auth: Record<string, string>, csv: string, bank = 'hbl', mapping?: object) => {
    const r = http().post('/api/v1/bank-imports').set(auth).field('bank', bank).attach('file', Buffer.from(csv), 'statement.csv');
    return mapping ? r.field('mapping', JSON.stringify(mapping)) : r;
  };

  beforeAll(async () => {
    app = await bootApp();
    const sa = await createSchool(app, 'bank-alpha');
    A = { Authorization: `Bearer ${(await loginToken(app, 'bank-alpha', sa.ownerEmail)).accessToken}` };
    const sb = await createSchool(app, 'bank-beta');
    B = { Authorization: `Bearer ${(await loginToken(app, 'bank-beta', sb.ownerEmail)).accessToken}` };
    const roles = await http().get('/api/v1/roles').set(A);
    await http().post('/api/v1/users').set(A).send({ name: 'T', email: 't@bank-alpha.test', password: 'RolePassword1', roleIds: [roles.body.find((r: any) => r.key === 'teacher').id] }).expect(201);
    teacher = { Authorization: `Bearer ${(await loginToken(app, 'bank-alpha', 't@bank-alpha.test', 'RolePassword1')).accessToken}` };

    const year = (await http().post('/api/v1/academic-years').set(A).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' }).expect(201)).body.id;
    const cls = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 5', sortOrder: 5 }).expect(201)).body.id;
    const sec = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'A' }).expect(201)).body.id;
    for (const [name, adm, phone] of [['Ali', 'AN-501', '03001111111'], ['Zara', 'AN-502', '03002222222'], ['Usman', 'AN-503', '03003333333']]) {
      const r = await http().post('/api/v1/students').set(A).send({
        admissionNo: adm, firstName: name, gender: 'male', dateOfBirth: '2016-01-01', admissionDate: '2026-04-01', sectionId: sec,
        guardians: [{ name: `${name} Father`, relationship: 'father', phone }],
      }).expect(201);
      const p = await http().get(`/api/v1/students/${r.body.id}`).set(A);
      st[name] = { id: r.body.id, code: p.body.student.studentCode };
    }
    const head = (await http().post('/api/v1/fee-heads').set(A).send({ name: 'Tuition fee', frequency: 'monthly' }).expect(201)).body.id;
    await http().put('/api/v1/fee-structures').set(A).send({ academicYearId: year, items: [{ classId: cls, feeHeadId: head, amount: RS(4500) }] }).expect(200);
    await http().post('/api/v1/invoices/generate').set(A).send({ period: '2026-12' }).expect(200);
    const inv = await http().get(`/api/v1/invoices?studentId=${st.Zara.id}`).set(A);
    invoiceNo = inv.body.data[0].invoiceNo;
  });
  afterAll(async () => app.close());

  const statement = () =>
    [
      'Date,Description,Reference,Debit,Credit,Balance',
      `03/12/2026,IBFT ${st.Ali.code.replace('-', ' ')} ALI FEE,FT001,,4500,10000`, // "STU 000001" with a space
      `03/12/2026,Fee for voucher ${invoiceNo},FT002,,"4,500.00",14500`,
      '04/12/2026,CASH DEP adm AN-503 Usman,FT003,,6000,20500', // more than due
      '04/12/2026,IBFT FROM UNKNOWN PERSON,FT004,,2000,22500',
      '05/12/2026,K-ELECTRIC BILL,FT005,3000,,19500',
    ].join('\n');

  it('only people who collect fees can import', async () => {
    await upload(teacher, statement()).expect(403);
    await upload(A, statement(), 'not-a-bank').expect(400);
  });

  it('matches deposits by Student ID, voucher number and admission number', async () => {
    const r = await upload(A, statement()).expect(200);
    expect(r.body).toMatchObject({ deposits: 4, debits: 1, matched: 2, review: 1, unmatched: 1 });
    importId = r.body.id;
    const d = await http().get(`/api/v1/bank-imports/${importId}`).set(A).expect(200);
    const byRef = Object.fromEntries(d.body.rows.map((x: any) => [x.reference, x]));
    expect(byRef.FT001).toMatchObject({ status: 'matched', matchReason: 'student_id', studentId: st.Ali.id });
    expect(byRef.FT002).toMatchObject({ status: 'matched', matchReason: 'voucher', studentId: st.Zara.id });
    expect(byRef.FT003).toMatchObject({ status: 'review', matchReason: 'admission_no', studentId: st.Usman.id });
    expect(byRef.FT003.message).toContain('More than the fee due');
    expect(byRef.FT004.status).toBe('unmatched');
    expect(d.body.readyAmount).toBe(RS(9000));
  });

  it('other schools cannot see the statement', async () => {
    await http().get(`/api/v1/bank-imports/${importId}`).set(B).expect(404);
    expect((await http().get('/api/v1/bank-imports').set(B).expect(200)).body.items).toHaveLength(0);
  });

  it('posts matched deposits as payments with receipts', async () => {
    const r = await http().post(`/api/v1/bank-imports/${importId}/post`).set(A).send({}).expect(200);
    expect(r.body).toMatchObject({ posted: 2, failed: 0, amount: RS(9000) });
    const fees = await http().get(`/api/v1/students/${st.Ali.id}/fees`).set(A).expect(200);
    expect(fees.body.outstanding).toBe(0);
    expect(fees.body.payments[0]).toMatchObject({ method: 'bank', amount: RS(4500) });
    const d = await http().get(`/api/v1/bank-imports/${importId}`).set(A);
    expect(d.body.rows.filter((x: any) => x.status === 'posted').every((x: any) => x.receiptNo?.startsWith('RCT-'))).toBe(true);
  });

  it('an unknown deposit can be given to a student by hand, or ignored', async () => {
    const d = await http().get(`/api/v1/bank-imports/${importId}`).set(A);
    const unknown = d.body.rows.find((x: any) => x.reference === 'FT004');
    const over = d.body.rows.find((x: any) => x.reference === 'FT003');
    const a = await http().put(`/api/v1/bank-imports/${importId}/rows/${unknown.id}`).set(A).send({ studentId: st.Usman.id }).expect(200);
    expect(a.body.status).toBe('matched');
    await http().post(`/api/v1/bank-imports/${importId}/rows/${over.id}/ignore`).set(A).send({}).expect(200);
    const r = await http().post(`/api/v1/bank-imports/${importId}/post`).set(A).send({}).expect(200);
    expect(r.body.posted).toBe(1);
    const fees = await http().get(`/api/v1/students/${st.Usman.id}/fees`).set(A);
    expect(fees.body.outstanding).toBe(RS(2500));
    // Posted rows are locked.
    await http().put(`/api/v1/bank-imports/${importId}/rows/${unknown.id}`).set(A).send({ studentId: null }).expect(400);
  });

  it('uploading the same statement again never posts twice', async () => {
    const r = await upload(A, statement()).expect(200);
    expect(r.body.duplicate).toBe(3);
    const p = await http().post(`/api/v1/bank-imports/${r.body.id}/post`).set(A).send({}).expect(200);
    expect(p.body.posted).toBe(0);
    const pays = await http().get('/api/v1/payments?from=2026-12-01&to=2026-12-31').set(A);
    expect(pays.body.total).toBe(3);
  });

  it('asks for columns when it cannot detect them, then remembers them for the bank', async () => {
    const odd = 'Dt,Info,Money\n06/12/2026,Fee STU-000002,1000\n';
    const first = await upload(A, odd, 'meezan').expect(200);
    expect(first.body.needsMapping).toBe(true);
    expect(first.body.headers).toEqual(['Dt', 'Info', 'Money']);
    const second = await upload(A, odd, 'meezan', { date: 'Dt', description: 'Info', amount: 'Money' }).expect(200);
    expect(second.body.deposits).toBe(1);
    const third = await upload(A, odd.replace('06/12', '07/12'), 'meezan').expect(200);
    expect(third.body.deposits).toBe(1); // remembered
  });

  it('saves the school bank in fee settings', async () => {
    const r = await http().put('/api/v1/fees/settings').set(A).send({ dueDay: 10, lateFee: 0, receiptFormat: 'a5', bankKey: 'meezan', bankAccountTitle: 'Al-Noor School', bankAccountNo: '0101-1234567' }).expect(200);
    expect(r.body).toMatchObject({ bankKey: 'meezan', bankAccountNo: '0101-1234567' });
    await http().put('/api/v1/fees/settings').set(A).send({ dueDay: 10, lateFee: 0, receiptFormat: 'a5', bankKey: 'fake' }).expect(422);
    const banks = await http().get('/api/v1/bank-imports/banks').set(A).expect(200);
    expect(banks.body.length).toBeGreaterThan(25);
  });
});
