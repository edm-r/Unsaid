import { readFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import { renderOtpEmail } from './otp-template.js';

export interface OtpMailTransport {
  send(email: string, code: string, expiresInMinutes: number): Promise<void>;
  close(): void;
}

export class GmailTransport implements OtpMailTransport {
  private readonly transporter;
  private readonly user: string;

  constructor() {
    const file = process.env.GMAIL_APP_PASSWORD_FILE;
    this.user = process.env.GMAIL_USER ?? '';
    if (!file || !/^[a-zA-Z0-9._+-]+@gmail\.com$/.test(this.user)) throw new Error('Gmail configuration is required');
    let password: string;
    try { password = readFileSync(file, 'utf8').trim().replace(/\s/g, ''); } catch { throw new Error('Gmail secret is unavailable'); }
    if (!/^[a-zA-Z0-9]{16}$/.test(password)) throw new Error('Gmail application password is invalid');
    this.transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: this.user, pass: password },
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
      logger: false, debug: false,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    });
  }

  async send(email: string, code: string, expiresInMinutes: number): Promise<void> {
    const message = renderOtpEmail({ code, expiresInMinutes });
    try {
      const info = await this.transporter.sendMail({
        from: { name: 'Unsaid', address: this.user }, to: email,
        subject: message.subject, html: message.html, text: message.text,
        attachments: message.attachments,
        disableUrlAccess: true,
      });
      if (!info.accepted?.some((address: unknown) => typeof address === 'string' && address.toLowerCase() === email.toLowerCase())) {
        throw new Error('Email was not accepted');
      }
    } catch { throw new Error('Email delivery failed'); }
  }

  close(): void { this.transporter.close(); }
}
