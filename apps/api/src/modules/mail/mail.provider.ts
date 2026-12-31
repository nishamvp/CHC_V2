import { Injectable } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId?: string;
}

export abstract class MailProvider {
  abstract send(mail: Mail): Promise<void>;
}

@Injectable()
export class SmtpMailProvider extends MailProvider {
  private readonly transport: Transporter;
  private readonly from: string;

  constructor() {
    super();
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } =
      process.env;
    if (!SMTP_HOST || !SMTP_FROM)
      throw new Error('SMTP_HOST and SMTP_FROM are required');

    const port = Number(SMTP_PORT ?? 587);
    this.from = SMTP_FROM;
    this.transport = createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: process.env.SMTP_REQUIRE_TLS !== 'false', // safe by default
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(mail: Mail): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...mail });
  }
}
