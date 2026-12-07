import { useEffect, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { Notice } from './ui'

type Key = 'invites' | 'draws' | 'event_changes' | 'gift_reminders' | 'tips'
type Prefs = Record<Key, boolean>

const ROWS: { k: Key; title: string; hint: string }[] = [
  { k: 'invites', title: 'Invitations', hint: 'Un proche vous invite à un événement, à un cadeau commun ou à gérer une liste avec lui.' },
  { k: 'draws', title: 'Tirages au sort', hint: 'Le tirage d\'un de vos événements a eu lieu.' },
  { k: 'event_changes', title: 'Changements d\'un événement', hint: 'La date, l\'heure ou le lieu d\'un de vos événements change.' },
  { k: 'gift_reminders', title: 'Rappels avant une remise', hint: '7 jours puis 2 jours avant, seulement s\'il reste un cadeau à choisir ou à acheter.' },
  { k: 'tips', title: 'Conseils pour bien démarrer', hint: 'Quelques e-mails au début, pour compléter et partager votre liste.' },
]
const ALL_ON: Prefs = { invites: true, draws: true, event_changes: true, gift_reminders: true, tips: true }

/** Mon profil › E-mails : chaque utilisateur choisit les e-mails qu'il reçoit (les notifications dans le site restent) */
export default function EmailPrefs({ userId }: { userId: string }) {
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('')

  useEffect(() => {
    supabase.from('email_prefs').select('invites,draws,event_changes,gift_reminders,tips').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => { if (error) setErr(errMsg(error)); setPrefs({ ...ALL_ON, ...(data as Partial<Prefs> | null ?? {}) }) })
  }, [userId])

  const toggle = async (k: Key, on: boolean) => {
    if (!prefs) return
    const next = { ...prefs, [k]: on }
    setPrefs(next); setErr(''); setMsg('')
    const { error } = await supabase.from('email_prefs').upsert({ user_id: userId, ...next, updated_at: new Date().toISOString() })
    if (error) { setErr(errMsg(error)); setPrefs(prefs) } else setMsg('Préférences enregistrées.')
  }

  return (
    <section className="card stack mt" id="e-mails">
      <h2>E-mails</h2>
      <p className="small muted" style={{ margin: 0 }}>Choisissez ce que vous recevez par e-mail. Vous voyez toujours tout dans les notifications du site (la cloche). Les codes de connexion, eux, sont toujours envoyés.</p>
      <Notice>{err}</Notice><Notice kind="ok">{msg}</Notice>
      {!prefs ? <p className="small muted">Chargement…</p> : ROWS.map(r => (
        <label key={r.k} className="kid-check">
          <input type="checkbox" checked={prefs[r.k]} onChange={e => toggle(r.k, e.target.checked)} />
          <span><strong>{r.title}</strong><br /><span className="muted small">{r.hint}</span></span>
        </label>
      ))}
    </section>
  )
}
