// Envoi d'un mail préparé par providerRequest().
// Si SMTP_HOST, SMTP_USER et SMTP_PASS sont définis (Gandi : mail.gandi.net, port 465),
// le mail part par SMTP ; sinon il part par l'API (Brevo ou Resend), comme avant.
// Les fonctions Supabase ne peuvent pas sortir sur les ports 25 et 587 : on utilise 465 (SSL).

export type MailKind = 'invites' | 'draws' | 'event_changes' | 'gift_reminders' | 'tips'

/** Adresses (en minuscules) qui ont refusé ce type d'e-mail dans « Mon profil › E-mails ». En cas de souci : aucune. */
export async function optedOut(kind: MailKind, emails: string[]): Promise<Set<string>> {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const list = emails.filter(Boolean)
  if (!url || !key || !list.length) return new Set()
  try {
    const r = await fetch(`${url}/rest/v1/rpc/email_opt_outs`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_kind: kind, p_emails: list }),
    })
    if (!r.ok) return new Set()
    const d = (await r.json()) as unknown[]
    return new Set(d.map(x => String(typeof x === 'object' && x ? Object.values(x)[0] : x).toLowerCase()))
  } catch { return new Set() }
}

/** Pied de page commun : lien vers le choix des e-mails */
function addFooter(body: Record<string, unknown>) {
  const site = (Deno.env.get('SITE_URL') ?? 'https://iwantthis.gift/').replace(/#.*$/, '').replace(/\/?$/, '/')
  const link = `${site}#/profil`
  const html = `<div style="max-width:560px;margin:0 auto;padding:0 20px 26px;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:12px;line-height:1.5;color:#9a90bf">Pour choisir les e-mails que vous recevez : <a href="${link}" style="color:#9a90bf">Mon profil › E-mails</a></div>`
  const text = `\n—\nPour choisir les e-mails que vous recevez : ${link} (Mon profil › E-mails)\n`
  for (const k of ['htmlContent', 'html']) {
    const v = body[k]
    if (typeof v === 'string') body[k] = v.includes('</body>') ? v.replace(/<\/body>(?![\s\S]*<\/body>)/, `${html}</body>`) : v + html
  }
  for (const k of ['textContent', 'text']) if (typeof body[k] === 'string') body[k] = (body[k] as string) + text
}

export const smtpOn = () => Boolean(Deno.env.get('SMTP_HOST') && Deno.env.get('SMTP_USER') && Deno.env.get('SMTP_PASS'))

type Sent = { ok: boolean; status: number; text: () => Promise<string> }
// deno-lint-ignore no-explicit-any
let transporter: any = null

export async function send(url: string, init: RequestInit): Promise<Sent> {
  const b = JSON.parse(String(init.body))
  addFooter(b)
  if (!smtpOn()) return fetch(url, { ...init, body: JSON.stringify(b) })
  // providerRequest('brevo', …) : { sender: {name, email}, to: [{email, name}], subject, htmlContent, textContent }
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
