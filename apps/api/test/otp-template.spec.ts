import { readFileSync } from 'node:fs';
import { renderOtpEmail } from '../src/mail/otp-template.js';

describe('verification email', () => {
  it('renders the actual leading-zero code and validity in both accessible alternatives', () => {
    const email = renderOtpEmail({ code: '012345', expiresInMinutes: 7 });
    expect(email.subject).toBe('Ton code de connexion Unsaid');
    expect(email.preview).toBe('Saisis ce code dans l’application pour continuer.');
    expect(email.html).toContain('lang="fr"');
    expect(email.html).toContain('>012 345</p>');
    expect(email.text).toContain('\n012 345\n');
    expect(email.html).toContain('Valable 7 minutes.');
    expect(email.text).toContain('Valable 7 minutes.');
    expect(email.text).toContain('Tu peux ignorer cet e-mail.');
    expect(email.subject).not.toContain('012345');
    expect(email.preview).not.toContain('012345');
  });

  it('does not hardcode the Figma demonstration code or an expiry duration', () => {
    const first = renderOtpEmail({ code: '654321', expiresInMinutes: 1 });
    const second = renderOtpEmail({ code: '000000', expiresInMinutes: 10 });
    expect(first.html).toContain('>654 321</p>');
    expect(first.text).toContain('Valable 1 minute.');
    expect(second.text).toContain('000 000');
    expect(second.text).toContain('Valable 10 minutes.');
    expect(first.html).not.toContain('482 619');
    expect(first.html).not.toBe(second.html);
  });

  it('embeds only the shipped PNG through its matching Content-ID', () => {
    const email = renderOtpEmail({ code: '012345', expiresInMinutes: 10 });
    expect(email.attachments).toHaveLength(1);
    const logo = email.attachments[0]!;
    expect(logo.contentType).toBe('image/png');
    expect(logo.contentDisposition).toBe('inline');
    expect(email.html).toContain(`src="cid:${logo.cid}"`);
    const png = readFileSync(logo.path);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.readUInt32BE(16)).toBe(144);
    expect(png.readUInt32BE(20)).toBeGreaterThan(0);
    expect(email.html).not.toMatch(/(?:https?:\/\/|data:|<script\b|<iframe\b|<form\b|<svg\b|@import)/i);
    expect(email.html.match(/src="[^"]+"/g)).toEqual([`src="cid:${logo.cid}"`]);
  });

  it('keeps responsive widths and the documented font fallback without external resources', () => {
    const { html } = renderOtpEmail({ code: '012345', expiresInMinutes: 10 });
    expect(html).toContain('max-width:600px');
    expect(html).toContain('@media only screen and (max-width: 620px)');
    expect(html).toContain("font-family:'Plus Jakarta Sans',Arial,sans-serif");
    expect(html).toContain('role="presentation"');
  });

  it.each(['12345', '1234567', 'abcdef', '<svg/>', '１２３４５６', '123456\r\nBcc:test@example.invalid'])('rejects invalid or injected codes with a sanitized error', (code) => {
    expect(() => renderOtpEmail({ code, expiresInMinutes: 10 })).toThrow(new Error('Invalid verification email input'));
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])('rejects invalid expiration values', (expiresInMinutes) => {
    expect(() => renderOtpEmail({ code: '012345', expiresInMinutes })).toThrow(new Error('Invalid verification email input'));
  });
});
