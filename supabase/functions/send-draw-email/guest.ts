// E-mail d'un tirage au sort à une personne PAS ENCORE INSCRITE : le nom tiré + son lien personnel
// (même fichier dans send-draw-email et send-reminders)

export interface GuestDrawRow {
  invite_id: string; email: string; guest_name: string; kid: boolean
  receiver_name: string | null; draw_name: string
  event_id: string; event_name: string; event_date: string; organizer: string | null
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function dateLong(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Regroupe les lignes par invitation (une personne peut être dans plusieurs tirages) */
export function byInvite(rows: GuestDrawRow[]): GuestDrawRow[][] {
  const m = new Map<string, GuestDrawRow[]>()
  for (const r of rows) m.set(r.invite_id, [...(m.get(r.invite_id) ?? []), r])
  return [...m.values()]
}

export function buildGuestDraw(rows: GuestDrawRow[], site: string, appName: string, reminder = false): { subject: string; html: string; text: string; link: string } {
  const r0 = rows[0]
  const base = site.replace(/#.*$/, '').replace(/\/?$/, '/')
  const link = `${base}?i=${encodeURIComponent(r0.invite_id)}`
  const org = r0.organizer || 'Un proche'
  const who = (r: GuestDrawRow) => r.receiver_name || 'quelqu\'un'
  const first = who(r0)
  const kid = r0.kid
  const subject = (reminder ? 'Petit rappel : ' : '') + (kid
    ? `🎁 ${r0.guest_name} offre un cadeau à ${first} (${r0.event_name})`
    : `🎁 Vous offrez un cadeau à ${first} (${r0.event_name})`)
  const when = dateLong(r0.event_date)
  const intro = kid
    ? `<strong>${esc(org)}</strong> a inscrit <strong>${esc(r0.guest_name)}</strong> au tirage au sort de « ${esc(r0.event_name)} ». Vous recevez cet e-mail en tant que parent.`
    : `<strong>${esc(org)}</strong> vous a inscrit au tirage au sort de « ${esc(r0.event_name)} ».`
  const results = rows.map(r => `<div style="background:#fff;border:2px dashed #ff4d8d;border-radius:16px;padding:18px;text-align:center;margin:0 0 12px">
    <div style="font-size:14px;color:#6b5f9a;margin:0 0 6px">${kid ? `${esc(r.guest_name)} offre un cadeau à` : 'Vous offrez un cadeau à'}${rows.length > 1 ? ` · ${esc(r.draw_name)}` : ''}</div>
    <div style="font-size:28px;font-weight:800;line-height:1.2">${esc(who(r))}</div></div>`).join('')
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#fffaf1;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#2a2150">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
  <h1 style="font-size:24px;line-height:1.2;margin:0 0 6px">🎲 ${esc(r0.event_name)}</h1>
  <p style="margin:0 0 18px;color:#6b5f9a">${esc(when)}</p>
  ${reminder ? '<p style="font-size:15px;line-height:1.55;margin:0 0 14px">Petit rappel, au cas où cet e-mail serait passé inaperçu 🙂</p>' : ''}
  <p style="font-size:16px;line-height:1.55;margin:0 0 16px">Bonjour,</p>
  <p style="font-size:16px;line-height:1.55;margin:0 0 16px">${intro} Voici le résultat, chut… <strong>c'est un secret</strong> 🤫</p>
  ${results}
  <p style="font-size:16px;line-height:1.55;margin:16px 0 0">Pour voir ce qui fait plaisir à ${esc(first)}, et ${kid ? `faire la liste d'envies de ${esc(r0.guest_name)}` : 'faire votre propre liste d\'envies'} pour la personne qui ${kid ? `a tiré ${esc(r0.guest_name)}` : 'vous a tiré'}, inscrivez-vous sur ${esc(appName)} :</p>
  <p style="margin:20px 0"><a href="${esc(link)}" style="display:inline-block;background:#ff4d8d;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:14px">Voir la liste de ${esc(first)}</a></p>
  <p style="font-size:13px;line-height:1.5;color:#6b5f9a;margin:0 0 6px">Gratuit et sans mot de passe : un code reçu par e-mail ou votre compte Google. Vous pouvez vous inscrire avec l'adresse de votre choix : ce lien est personnel, il vous retrouve quoi qu'il arrive.</p>
  <p style="font-size:12px;color:#9a90bf;margin:14px 0 0">Si le bouton ne marche pas : ${esc(link)}</p>
</div></body></html>`
  const lines = rows.map(r => `${kid ? `${r.guest_name} offre un cadeau à` : 'Vous offrez un cadeau à'} : ${who(r)}${rows.length > 1 ? ` (${r.draw_name})` : ''}`).join('\n')
  const text = `🎲 ${r0.event_name} — ${when}\n\n${reminder ? 'Petit rappel !\n\n' : ''}Bonjour,\n\n${kid ? `${org} a inscrit ${r0.guest_name} au tirage au sort de « ${r0.event_name} ».` : `${org} vous a inscrit au tirage au sort de « ${r0.event_name} ».`} Voici le résultat (c'est un secret) :\n\n${lines}\n\nPour voir la liste de ${first} et faire ${kid ? `celle de ${r0.guest_name}` : 'la vôtre'}, inscrivez-vous (gratuit, sans mot de passe, avec l'adresse de votre choix) :\n${link}\n`
  return { subject, html, text, link }
}
