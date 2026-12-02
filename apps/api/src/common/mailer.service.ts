import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config';

export type Mail = { to: string; subject: string; text: string };

/**
 * Outgoing email. In development and test, mail is written to the server log (and kept in
 * memory for tests). Production must plug in a real provider (SES / Resend / SMTP) here.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('Mailer');
  readonly sent: Mail[] = [];

  async send(mail: Mail) {
    if (config.NODE_ENV === 'production') {
      // No provider wired yet: never crash the request, but make the gap visible in the logs.
      // Until a provider is configured, an owner can set a user's password from Users & roles.
      this.logger.warn(`Email NOT sent (no email provider configured): to=${mail.to} subject="${mail.subject}"`);
      return;
    }
    this.sent.push(mail);
    if (config.NODE_ENV !== 'test') this.logger.log(`[DEV EMAIL] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
  }
}
