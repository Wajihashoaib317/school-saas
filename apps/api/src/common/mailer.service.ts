import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { config } from '../config';

export type Mail = { to: string; subject: string; text: string };

/** "Name <email>" or "email" → parts. */
export function parseFrom(from: string) {
  const m = from.match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  return m ? { name: m[1].replace(/^"|"$/g, '') || undefined, email: m[2] } : { name: undefined, email: from.trim() };
}

/**
 * Outgoing email.
 * - development / test, or no provider configured: written to the log (kept in memory for tests)
 * - brevo / resend: sent over HTTPS
 * - smtp: sent through an SMTP server (needs outbound ports 465/587)
 * Sending never throws into the request: a failed email is logged, and the user-facing flow stays the same.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('Mailer');
  readonly sent: Mail[] = [];
  private smtp?: Transporter;

  get provider() {
    if (config.NODE_ENV === 'test') return 'log';
    return config.EMAIL_PROVIDER ?? 'log';
  }

  get configured() {
    const p = this.provider;
    if (p === 'log') return false;
    if (!config.EMAIL_FROM) return false;
    if (p === 'smtp') return !!(config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASS);
    return !!config.EMAIL_API_KEY;
  }

  async send(mail: Mail) {
    if (!this.configured) {
      this.sent.push(mail);
      if (config.NODE_ENV === 'production') this.logger.warn(`Email NOT sent (no email provider configured): to=${mail.to} subject="${mail.subject}"`);
      else if (config.NODE_ENV !== 'test') this.logger.log(`[DEV EMAIL] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
      return false;
    }
    try {
      await this.deliver(mail);
      this.logger.log(`Email sent via ${this.provider}: to=${mail.to} subject="${mail.subject}"`);
      return true;
    } catch (e: any) {
      this.logger.error(`Email failed via ${this.provider}: to=${mail.to} — ${e?.message ?? e}`);
      return false;
    }
  }

  private async deliver(mail: Mail) {
    const from = parseFrom(config.EMAIL_FROM!);
    const timeout = AbortSignal.timeout(15_000);
    if (this.provider === 'brevo') {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': config.EMAIL_API_KEY!, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: from.email, name: from.name }, to: [{ email: mail.to }], subject: mail.subject, textContent: mail.text }),
        signal: timeout,
      });
      if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return;
    }
    if (this.provider === 'resend') {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${config.EMAIL_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: config.EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text }),
        signal: timeout,
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return;
    }
    this.smtp ??= nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT ?? 465,
      secure: (config.SMTP_PORT ?? 465) === 465,
      auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
      connectionTimeout: 15_000,
    });
    await this.smtp.sendMail({ from: config.EMAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text });
  }
}
