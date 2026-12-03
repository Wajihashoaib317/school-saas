'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Send, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, EmptyState, ErrorNote, PageHeader, PageLoader, Spinner, Textarea, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

type Msg = { role: 'user' | 'assistant'; content: string };
const SUGGESTIONS = [
  'Aaj ki report do: fees, haazri aur salary',
  'Is mahine kitni fees aayi aur kitni baqi hai?',
  'Sab se zyada baqaya kin bachon ka hai?',
  'Is saal ki bachat ya nuqsan kitna hai?',
  'Kis class ki fees sab se kam wasool hui?',
  'Aaj kitne bachay ghair-haazir hain?',
];

export default function AssistantPage() {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: () => api.get('/ai/status') });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('takhti-ai');
      if (saved) setMsgs(JSON.parse(saved));
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem('takhti-ai', JSON.stringify(msgs.slice(-20))); } catch { /* ignore */ }
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs]);
  const ask = useMutation({
    mutationFn: (history: Msg[]) => api.post('/ai/chat', { messages: history.slice(-12) }),
    onSuccess: (r: any) => setMsgs((m) => [...m, { role: 'assistant', content: r.reply }]),
  });
  const send = (q?: string) => {
    const content = (q ?? text).trim();
    if (!content || ask.isPending) return;
    const next = [...msgs, { role: 'user' as const, content }];
    setMsgs(next);
    setText('');
    ask.mutate(next);
  };
  if (status.isLoading) return <PageLoader />;
  if (status.data?.enabled && !status.data?.inPlan) {
    return (
      <>
        <PageHeader title="AI assistant" />
        <EmptyState icon={<Sparkles className="h-5 w-5" />} title="AI assistant is not in your plan" description="It comes with the Premium and Enterprise plans. Contact Takhti to upgrade, then ask questions about your school in Urdu or English." />
      </>
    );
  }
  if (!status.data?.enabled) {
    return (
      <>
        <PageHeader title="AI assistant" />
        <EmptyState icon={<Sparkles className="h-5 w-5" />} title="The AI assistant is not switched on yet" description="The platform admin needs to add an AI key in the server settings. Then you can ask questions about your school in Urdu or English." />
      </>
    );
  }
  return (
    <>
      <PageHeader title="AI assistant" description="Ask about fees, attendance, results and accounts in Urdu, Roman Urdu or English. It only reads data — it cannot change anything."
        actions={msgs.length > 0 && <Button variant="ghost" onClick={() => setMsgs([])}><Trash2 className="h-4 w-4" /> New chat</Button>} />
      <Card className="flex min-h-[60vh] flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {msgs.length === 0 && (
            <div className="py-6 text-center">
              <Sparkles className="mx-auto h-8 w-8 text-brand" />
              <p className="mt-2 font-medium">Kya poochna chahte hain?</p>
              <div className="mx-auto mt-4 flex max-w-2xl flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)} className="rounded-full border px-3 py-1.5 text-sm hover:border-brand hover:text-brand">{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm', m.role === 'user' ? 'bg-brand text-white' : 'border bg-surface')}>{m.content}</div>
            </div>
          ))}
          {ask.isPending && <div className="flex items-center gap-2 text-sm text-fg-muted"><Spinner className="h-4 w-4" /> Data dekh raha hoon…</div>}
          <ErrorNote message={ask.error ? errorMessage(ask.error) : null} />
          <div ref={end} />
        </div>
        <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="Sawal likhein…" aria-label="Your question" className="min-h-[44px] flex-1 resize-none"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <Button type="submit" disabled={!text.trim() || ask.isPending} aria-label="Send"><Send className="h-4 w-4" /></Button>
        </form>
      </Card>
      <p className="mt-2 text-xs text-fg-muted">Answers come from your school’s data. Check important figures in the reports before acting on them.</p>
    </>
  );
}
