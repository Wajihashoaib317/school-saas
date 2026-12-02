import { MailerService, parseFrom } from '../src/common/mailer.service';
import { config } from '../src/config';

describe('Mailer', () => {
  const orig = { ...config };
  afterEach(() => Object.assign(config, orig));

  it('parses sender names', () => {
    expect(parseFrom('Takhti <no-reply@takhti.online>')).toEqual({ name: 'Takhti', email: 'no-reply@takhti.online' });
    expect(parseFrom('no-reply@takhti.online')).toEqual({ name: undefined, email: 'no-reply@takhti.online' });
  });

  it('sends through Brevo and Resend over HTTPS', async () => {
    const calls: any[] = [];
    const realFetch = global.fetch;
    global.fetch = (async (url: string, init: any) => {
      calls.push({ url, init });
      return new Response('{}', { status: 201 });
    }) as any;
    try {
      Object.assign(config, { NODE_ENV: 'production', EMAIL_FROM: 'Takhti <no-reply@takhti.online>', EMAIL_API_KEY: 'k1', EMAIL_PROVIDER: 'brevo' });
      const m = new MailerService();
      expect(await m.send({ to: 'a@b.pk', subject: 'S', text: 'T' })).toBe(true);
      expect(calls[0].url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(calls[0].init.headers['api-key']).toBe('k1');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({ sender: { email: 'no-reply@takhti.online', name: 'Takhti' }, to: [{ email: 'a@b.pk' }] });
      Object.assign(config, { EMAIL_PROVIDER: 'resend' });
      expect(await new MailerService().send({ to: 'a@b.pk', subject: 'S', text: 'T' })).toBe(true);
      expect(calls[1].url).toBe('https://api.resend.com/emails');
      expect(calls[1].init.headers.authorization).toBe('Bearer k1');
    } finally {
      global.fetch = realFetch;
    }
  });

  it('a provider error is logged, not thrown', async () => {
    const realFetch = global.fetch;
    global.fetch = (async () => new Response('bad key', { status: 401 })) as any;
    try {
      Object.assign(config, { NODE_ENV: 'production', EMAIL_FROM: 'x@y.pk', EMAIL_API_KEY: 'bad', EMAIL_PROVIDER: 'brevo' });
      expect(await new MailerService().send({ to: 'a@b.pk', subject: 'S', text: 'T' })).toBe(false);
    } finally {
      global.fetch = realFetch;
    }
  });
});
