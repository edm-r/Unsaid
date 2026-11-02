import { fileURLToPath } from 'node:url';

export const OTP_EMAIL_SUBJECT = 'Ton code de connexion Unsaid';
export const OTP_EMAIL_PREVIEW = 'Saisis ce code dans l’application pour continuer.';
export const OTP_EMAIL_LOGO_CID = 'unsaid-signature';

export type OtpEmailInput = {
  code: string;
  expiresInMinutes: number;
};

export type OtpEmail = {
  subject: string;
  preview: string;
  html: string;
  text: string;
  attachments: Array<{
    filename: string;
    path: string;
    cid: string;
    contentType: 'image/png';
    contentDisposition: 'inline';
  }>;
};

/** Figma V3 573:1082. Rendering is pure; the mail transport reads the static CID asset. */
export function renderOtpEmail({ code, expiresInMinutes }: OtpEmailInput): OtpEmail {
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)
    || !Number.isSafeInteger(expiresInMinutes) || expiresInMinutes < 1) {
    throw new Error('Invalid verification email input');
  }

  const displayCode = `${code.slice(0, 3)} ${code.slice(3)}`;
  const expiry = `Valable ${expiresInMinutes} minute${expiresInMinutes === 1 ? '' : 's'}.`;
  const text = [
    'Unsaid',
    '',
    'Ton espace t’attend.',
    '',
    'Pour continuer dans Unsaid, saisis ce code dans l’application :',
    '',
    'TON CODE DE CONNEXION',
    displayCode,
    expiry,
    '',
    'Ce code est personnel.',
    'Ne le partage avec personne.',
    '',
    'Tu n’as pas demandé ce code ?',
    'Tu peux ignorer cet e-mail.',
    '',
    'À très vite,',
    'L’équipe Unsaid',
    '',
    'Unsaid · Un espace rien qu’à vous.',
    'Cet e-mail fait suite à ta demande de connexion.',
  ].join('\n');

  // Tables and inline defaults remain readable when a mail client ignores media queries.
  // The documented Arial fallback needs no remote font, tracking pixel or other network asset.
  const html = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${OTP_EMAIL_SUBJECT}</title>
  <style>
    body, table, td, p { margin: 0; }
    table { border-spacing: 0; }
    img { border: 0; outline: none; text-decoration: none; }
    @media only screen and (max-width: 620px) {
      .outer-padding { padding: 16px !important; }
      .intro-padding { padding: 24px !important; }
      .body-padding { padding: 28px 24px 24px !important; }
      .brand { width: 128px !important; height: auto !important; }
      .heading { font-size: 28px !important; line-height: 36px !important; }
      .code-padding { padding: 20px !important; }
      .code { font-size: 36px !important; line-height: 48px !important; letter-spacing: 2px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#F6EFF5;color:#291928;font-family:'Plus Jakarta Sans',Arial,sans-serif;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;" aria-hidden="true">${OTP_EMAIL_PREVIEW}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F6EFF5" style="width:100%;background-color:#F6EFF5;">
    <tr>
      <td class="outer-padding" align="center" style="padding:40px 16px;">
        <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            <td style="background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 4px 20px rgba(115,31,74,0.043);">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                <tr><td height="5" style="height:5px;line-height:5px;font-size:0;background-color:#D91A62;border-radius:24px 24px 0 0;">&nbsp;</td></tr>
                <tr>
                  <td class="intro-padding" style="padding:40px;background-color:#F0DCFF;background-image:linear-gradient(180deg,#F0DCFF 0%,#FFD5E1 42%,#FFF7FB 100%);">
                    <img class="brand" src="cid:${OTP_EMAIL_LOGO_CID}" alt="Unsaid" width="144" style="display:block;width:144px;max-width:100%;height:auto;">
                    <h1 class="heading" style="margin:28px 0 12px;font-size:34px;line-height:42px;font-weight:700;letter-spacing:-0.8px;color:#291928;">Ton espace t’attend.</h1>
                    <p style="margin:0;font-size:16px;line-height:26px;font-weight:400;color:#291928;">Pour continuer dans Unsaid, saisis ce code dans l’application&nbsp;:</p>
                  </td>
                </tr>
                <tr>
                  <td class="body-padding" style="padding:32px 40px 40px;background-color:#FFFFFF;border-radius:0 0 24px 24px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                      <tr>
                        <td class="code-padding" align="center" style="padding:24px;background-color:#FFF7FB;border:1px solid #E9DCE6;border-radius:20px;text-align:center;">
                          <p style="margin:0 0 12px;font-size:10px;line-height:16px;font-weight:500;letter-spacing:1px;color:#76606F;">TON CODE DE CONNEXION</p>
                          <p class="code" dir="ltr" style="margin:0;font-size:44px;line-height:56px;font-weight:700;letter-spacing:5px;white-space:nowrap;color:#D91A62;">${displayCode}</p>
                          <p style="margin:12px 0 0;font-size:11px;line-height:16px;font-weight:500;color:#76606F;">${expiry}</p>
                        </td>
                      </tr>
                      <tr><td style="padding-top:24px;"><p style="margin:0;font-size:14px;line-height:22px;font-weight:400;color:#76606F;">Ce code est personnel.<br>Ne le partage avec personne.</p></td></tr>
                      <tr><td style="padding-top:24px;padding-bottom:24px;"><div style="height:1px;background-color:#E9DCE6;line-height:1px;font-size:0;">&nbsp;</div></td></tr>
                      <tr><td><p style="margin:0;font-size:14px;line-height:22px;font-weight:400;color:#76606F;">Tu n’as pas demandé ce code&nbsp;?<br>Tu peux ignorer cet e-mail.</p></td></tr>
                      <tr><td style="padding-top:24px;"><p style="margin:0;font-size:14px;line-height:23px;font-weight:400;color:#291928;">À très vite,<br>L’équipe Unsaid</p></td></tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-top:24px;text-align:center;color:#76606F;">
              <p style="margin:0 0 8px;font-size:12px;line-height:20px;font-weight:500;">Unsaid · Un espace rien qu’à vous.</p>
              <p style="margin:0;font-size:11px;line-height:18px;font-weight:500;">Cet e-mail fait suite à ta demande de connexion.</p>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject: OTP_EMAIL_SUBJECT,
    preview: OTP_EMAIL_PREVIEW,
    html,
    text,
    attachments: [{
      filename: 'unsaid-signature.png',
      path: fileURLToPath(new URL('./assets/unsaid-signature.png', import.meta.url)),
      cid: OTP_EMAIL_LOGO_CID,
      contentType: 'image/png',
      contentDisposition: 'inline',
    }],
  };
}
