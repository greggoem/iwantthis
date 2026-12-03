// Envoi d'un mail préparé par providerRequest().
// Si SMTP_HOST, SMTP_USER et SMTP_PASS sont définis (Gandi : mail.gandi.net, port 465),
// le mail part par SMTP ; sinon il part par l'API (Brevo ou Resend), comme avant.
// Les fonctions Supabase ne peuvent pas sortir sur les ports 25 et 587 : on utilise 465 (SSL).

export const smtpOn = () => Boolean(Deno.env.get('SMTP_HOST') && Deno.env.get('SMTP_USER') && Deno.env.get('SMTP_PASS'))

type Sent = { ok: boolean; status: number; text: () => Promise<string> }
// deno-lint-ignore no-explicit-any
let transporter: any = null

export async function send(url: string, init: RequestInit): Promise<Sent> {
  if (!smtpOn()) return fetch(url, init)
  // providerRequest('brevo', …) : { sender: {name, email}, to: [{email, name}], subject, htmlContent, textContent }
  const b = JSON.parse(String(init.body))
  const port = Number(Deno.env.get('SMTP_PORT') ?? 465)
  // chargé seulement si SMTP est configuré : un souci de module ne casse pas l'envoi par Brevo
  const nodemailer = (await import('npm:nodemailer@6.9.16')).default
  transporter ??= nodemailer.createTransport({
    host: Deno.env.get('SMTP_HOST')!, port, secure: port === 465,
    auth: { user: Deno.env.get('SMTP_USER')!, pass: Deno.env.get('SMTP_PASS')! },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  })
  const addr = (a: { email: string; name?: string }) => (a.name ? { name: a.name, address: a.email } : a.email)
  try {
    await transporter.sendMail({
      from: addr(b.sender), to: b.to.map(addr), subject: b.subject, html: b.htmlContent, text: b.textContent,
    })
    return { ok: true, status: 200, text: async () => '' }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    return { ok: false, status: 502, text: async () => `smtp: ${msg}` }
  }
}
