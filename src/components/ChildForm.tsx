import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { formatDateShort, todayISO } from '../lib/format'
import { KID_COLORS, KID_COLOR_KEYS } from '../lib/kids'
import { Notice } from './ui'

export interface ChildDraft { name: string; age: string; color: string; inEvents: boolean; kind: 'enfant' | 'proche'; events?: string[]; skipEvents?: string[] }

/** Ajouter ou modifier une liste gérée : un enfant, ou un adulte sans compte (prénom, âge, couleur, partage dans les événements) */
export default function ChildForm({ initial, submitLabel, onSubmit, onCancel, onDelete, pickEvents }: {
  initial: ChildDraft; submitLabel: (name: string) => string
  onSubmit: (d: ChildDraft) => Promise<string | null>; onCancel: () => void; onDelete?: () => void
  pickEvents?: boolean   // création : choisir les événements à venir auxquels il participe
}) {
  const { session } = useAuth()
  const [d, setD] = useState<ChildDraft>(pickEvents ? { ...initial, inEvents: false, events: [] } : initial)
  const [evs, setEvs] = useState<{ id: string; name: string; event_date: string }[] | null>(null)
  useEffect(() => {
    if (!pickEvents || !session) return
    supabase.from('event_members').select('events(id,name,event_date)').eq('user_id', session.user.id).then(({ data }) => {
      const list = ((data as unknown as { events: { id: string; name: string; event_date: string } | null }[]) ?? [])
        .map(r => r.events).filter((e): e is { id: string; name: string; event_date: string } => Boolean(e) && e!.event_date >= todayISO())
        .sort((a, b) => a.event_date.localeCompare(b.event_date))
      setEvs(list)
    })
  }, [pickEvents, session])
  const toggleEv = (id: string) => setD(x => ({ ...x, events: x.events?.includes(id) ? x.events.filter(e => e !== id) : [...(x.events ?? []), id] }))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const letter = (d.name.trim()[0] ?? '?').toUpperCase()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!d.name.trim()) { setErr('Indiquez le prénom.'); return }
    setBusy(true); setErr('')
    const skipEvents = pickEvents ? (evs ?? []).map(e => e.id).filter(id => !d.events?.includes(id)) : undefined
    const m = await onSubmit({ ...d, name: d.name.trim(), age: d.age.trim(), skipEvents })
    setBusy(false)
    if (m) setErr(m)
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted" style={{ margin: 0 }}>Pas besoin d'e-mail : vous gérez sa liste depuis votre compte. Vos proches la voient comme les autres listes.</p>
      <Notice>{err}</Notice>
      <div className="seg" role="radiogroup" aria-label="Pour qui ?" style={{ margin: 0 }}>
        <button type="button" role="radio" aria-checked={d.kind === 'enfant'} className={d.kind === 'enfant' ? 'on' : ''} onClick={() => setD({ ...d, kind: 'enfant' })}>Un enfant</button>
        <button type="button" role="radio" aria-checked={d.kind === 'proche'} className={d.kind === 'proche' ? 'on' : ''} onClick={() => setD({ ...d, kind: 'proche', age: '' })}>Un adulte</button>
      </div>
      <div className={`kid-fields${d.kind === 'proche' ? ' one' : ''}`}>
        <label>Prénom
          <input required maxLength={40} value={d.name} onChange={e => setD({ ...d, name: e.target.value })} autoFocus placeholder={d.kind === 'proche' ? 'Ex. Mamie Jeanne' : 'Ex. Léo'} />
        </label>
        {d.kind === 'enfant' && (
          <label><span>Âge <span className="muted">· facultatif</span></span>
            <input maxLength={20} value={d.age} onChange={e => setD({ ...d, age: e.target.value })} placeholder="Ex. 7" inputMode="text" />
          </label>
        )}
      </div>
      <fieldset className="kid-colors">
        <legend>Couleur de sa pastille</legend>
        <div className="row gap wrap">
          {KID_COLOR_KEYS.map(k => (
            <button key={k} type="button" aria-label={KID_COLORS[k].label} aria-pressed={d.color === k}
              className={`kid-color${d.color === k ? ' on' : ''}`} style={{ background: KID_COLORS[k].bg, color: KID_COLORS[k].fg }}
              onClick={() => setD({ ...d, color: k })}>{letter}</button>
          ))}
        </div>
      </fieldset>
      {pickEvents ? (
        <fieldset className="kid-events">
          <legend>Participe à quels événements ?</legend>
          {evs === null ? <p className="small muted">Chargement…</p> : evs.length === 0
            ? <p className="small muted" style={{ margin: 0 }}>Vous n'avez pas d'événement à venir.</p>
            : evs.map(ev => (
              <label key={ev.id} className="kid-check">
                <input type="checkbox" checked={Boolean(d.events?.includes(ev.id))} onChange={() => toggleEv(ev.id)} />
                <span><strong>{ev.name}</strong> <span className="muted small">· {formatDateShort(ev.event_date)}</span></span>
              </label>
            ))}
          <label className="kid-check">
            <input type="checkbox" checked={d.inEvents} onChange={e => setD({ ...d, inEvents: e.target.checked })} />
            <span>Aussi dans mes <strong>prochains</strong> événements<br /><span className="muted small">Ceux que vous créerez ou rejoindrez plus tard. Réglable ensuite événement par événement.</span></span>
          </label>
          {evs && evs.length > 0 && !d.events?.length && !d.inEvents && <p className="small muted" style={{ margin: 0 }}>Sans événement coché, sa liste n'est visible que des personnes à qui vous l'envoyez.</p>}
        </fieldset>
      ) : (
        <label className="kid-check">
          <input type="checkbox" checked={d.inEvents} onChange={e => setD({ ...d, inEvents: e.target.checked })} />
          <span><strong>Partager dans mes événements</strong><br /><span className="muted small">Sa liste est visible des invités de vos événements. Réglable aussi événement par événement.</span></span>
        </label>
      )}
      <div className="row between wrap gap">
        {onDelete ? <button type="button" className="btn btn-ghost danger" onClick={onDelete}>Supprimer sa liste</button> : <span />}
        <div className="row gap">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{submitLabel(d.name.trim() || (d.kind === 'proche' ? 'ce proche' : 'l\'enfant'))}</button>
        </div>
      </div>
    </form>
  )
}
