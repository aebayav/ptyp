// SMTP e-posta gönderimi (nodemailer). SMTP_HOST tanımlı değilse kapalıdır.
import nodemailer, { Transporter } from 'nodemailer';
import { config } from './config';

let transporter: Transporter | null = null;

export function isMailEnabled(): boolean {
  return Boolean(config.smtp.host && config.smtp.from);
}

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      // Gövdeler yalnızca sunucuda üretilen metindir; dosya/URL içeriği okunmasın
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
  return transporter;
}

export interface MailInput {
  to?: string | string[];
  bcc?: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Buffer | string; contentType?: string }[];
}

export async function sendMail(m: MailInput): Promise<void> {
  if (!isMailEnabled()) throw new Error('E-posta ayarları (SMTP_HOST, SMTP_FROM) tanımlı değil.');
  await getTransporter().sendMail({ from: config.smtp.from, ...m });
}
