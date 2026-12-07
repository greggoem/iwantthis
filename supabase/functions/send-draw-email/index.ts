// Envoie à chaque participant d'un tirage au sort l'e-mail « le tirage a eu lieu » (sans révéler le résultat).
// Appelée par le site avec la session de l'organisateur (verify_jwt). Les adresses ne quittent jamais le serveur.
// Secrets : SMTP_HOST + SMTP_USER + SMTP_PASS (+ SMTP_PORT, 465 par défaut) ou BREVO_API_KEY ou RESEND_API_KEY, MAIL_FROM, SITE_URL (facultatif), APP_NAME (facultatif)
import { createClient } from 'npm:@supabase/supabase-js@2'
import { buildDraw, buildOneDraw, providerRequest, type DrawMail, type OneDrawMail, type Provider } from './mail.ts'
import { optedOut, send, smtpOn } from './transport.ts'
import { buildGuestDraw, byInvite, type GuestDrawRow } from './guest.ts'

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Non connecté' }, 401)

  // draw_id : un tirage parmi plusieurs (site actuel) ; event_id : ancien tirage unique (anciennes versions du site)
  // invite_id : renvoyer son résultat à une personne pas encore inscrite
  let body: { event_id?: string; draw_id?: string; invite_id?: string }
  try { body = await req.json() } catch { return json({ error: 'Requête invalide' }, 400) }
  const drawId = String(body.draw_id ?? ''), eventId = String(body.event_id ?? ''), inviteId = String(body.invite_id ?? '')
  const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s)
  if (!isId(drawId) && !isId(eventId) && !isId(inviteId)) return json({ error: 'Requête invalide' }, 400)

  const brevo = Deno.env.get('BREVO_API_KEY'), resend = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM')
  // SMTP (Gandi) en priorité ; le mail est préparé au format Brevo puis envoyé par transport.ts
  const provider: Provider | null = smtpOn() ? 'brevo' : brevo ? 'brevo' : resend ? 'resend' : null
  const key = smtpOn() ? 'smtp' : brevo ?? resend
  if (!provider || !key || !from) return json({ sent: 0, reason: 'not_configured' })

  const url = Deno.env.get('SUPABASE_URL')!
  const user = await createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } }).auth.getUser()
  const uid = user.data.user?.id
  if (!uid) return json({ error: 'Non connecté' }, 401)

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const site = Deno.env.get('SITE_URL') ?? 'https://iwantthis.gift/', app = Deno.env.get('APP_NAME') ?? 'I Want This'

  // personnes pas encore inscrites : le nom tiré + leur lien personnel
  const sendGuests = async (rows: GuestDrawRow[]) => {
    let n = 0
    const off = await optedOut('draws', rows.map(r => r.email))
    for (const g of byInvite(rows)) {
      if (off.has(g[0].email.toLowerCase())) continue
      const mail = buildGuestDraw(g, site, app)
      const { url: u, init } = providerRequest(provider, key, from, { email: g[0].email, name: g[0].kid ? '' : g[0].guest_name }, mail)
      try {
        const resp = await send(u, init)
        if (resp.ok) n++; else console.error('envoi refusé', provider, resp.status, (await resp.text()).slice(0, 200))
      } catch (e) { console.error('envoi impossible', e) }
    }
    return n
  }
  if (isId(inviteId)) {
    const { data, error } = await admin.rpc('request_guest_draw_email', { p_invite: inviteId, p_user: uid })
    if (error) return json({ sent: 0, reason: 'refused', error: error.message })
    const rows = (data ?? []) as GuestDrawRow[]
    if (!rows.length) return json({ sent: 0, reason: 'refused', error: 'Cette personne n\'a pas encore de résultat de tirage.' })
    return json({ sent: await sendGuests(rows), total: 1 })
  }

  const { data, error } = isId(drawId)
    ? await admin.rpc('request_one_draw_emails', { p_draw: drawId, p_user: uid })
    : await admin.rpc('request_draw_emails', { p_event: eventId, p_user: uid })
  // invités pas encore inscrits (même si les e-mails des membres ont déjà été envoyés)
  let guests = 0, guestTotal = 0
  if (isId(drawId)) {
    const g = await admin.rpc('request_draw_guest_emails', { p_draw: drawId, p_user: uid })
    if (g.error) console.error('invités', g.error.message)
    const grows = (g.data ?? []) as GuestDrawRow[]
    guestTotal = byInvite(grows).length
    guests = await sendGuests(grows)
  }
  if (error) return guestTotal ? json({ sent: guests, total: guestTotal, guests }) : json({ sent: 0, reason: 'refused', error: error.message })
  const rows = (data ?? []) as (DrawMail | OneDrawMail)[]

  let sent = 0
  const off = await optedOut('draws', rows.map(r => r.email))
  for (const r of rows) {
    if (off.has(r.email.toLowerCase())) continue
    const mail = isId(drawId) ? buildOneDraw(r as OneDrawMail, site, app) : buildDraw(r as DrawMail, site, app, eventId)
    const { url: u, init } = providerRequest(provider, key, from, { email: r.email, name: r.display_name }, mail)
    try {
      const resp = await send(u, init)
      if (resp.ok) sent++; else console.error('envoi refusé', provider, resp.status, (await resp.text()).slice(0, 200))
    } catch (e) { console.error('envoi impossible', e) }
  }
  return json({ sent: sent + guests, total: rows.length + guestTotal, guests })
})
