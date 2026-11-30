import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { formatDate } from '../lib/format'
import { Notice, Spinner } from '../components/ui'
import Icon from '../components/Icon'

interface Info { event_id: string; event: string; date: string; image: string | null; name: string; kid: boolean; by: string | null; in_draw: boolean; member: boolean }

/**
 * Lien personnel « ?i=ID » reçu par e-mail (tirage au sort fait avant l'inscription) :
 * le compte connecté, QUELLE QUE SOIT SON ADRESSE, prend la place de l'invité dans l'événement et ses tirages.
 */
export default function ClaimInvite() {
  const { id } = useParams()
  const nav = useNavigate()
  const [info, setInfo] = useState<Info | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.rpc('invite_public_info', { p_invite: id }).then(({ data, error }) => {
      if (error) setErr(errMsg(error))
      setInfo((data as Info | null) ?? null)
    })
  }, [id])

  const claim = async () => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('claim_invite', { p_invite: id })
    setBusy(false)
    if (error) setErr(errMsg(error)); else nav(`/evenements/${data}#tirage`, { replace: true })
  }

  if (info === undefined) return <Spinner label="Chargement de l'invitation…" />
  if (!info) return (
    <div className="card stack join-card">
      <h1>Invitation déjà utilisée</h1>
      <Notice>{err}</Notice>
      <p className="muted">Ce lien a déjà servi. Si c'est vous qui vous êtes inscrit, retrouvez l'événement dans « Événements ». Sinon, demandez à l'organisateur de vous renvoyer l'e-mail.</p>
      <Link className="btn" to="/evenements">Mes événements</Link>
    </div>
  )

  return (
    <div className="card stack join-card">
      {info.image && <img className="join-img" src={info.image} alt="" />}
      <p className="small muted join-kicker">{info.by ? `${info.by} ${info.kid ? `a inscrit ${info.name}` : 'vous a inscrit'}` : 'Vous êtes invité(e)'}{info.in_draw ? ' au tirage au sort' : ''}</p>
      <h1>{info.event}</h1>
      <p className="ev-line"><Icon name="calendar" size={17} /><span>{(s => s.charAt(0).toUpperCase() + s.slice(1))(formatDate(info.date))}</span></p>
      <p className="small muted">
        {info.kid
          ? `En continuant, ${info.name} est ajouté à vos listes d'enfants et prend sa place dans l'événement${info.in_draw ? ' et le tirage' : ''}. Vous verrez à qui ${info.name} offre un cadeau, et pourrez remplir sa liste d'envies.`
          : `En continuant, ce compte prend la place de « ${info.name} » dans l'événement${info.in_draw ? ' et le tirage : vous retrouvez votre résultat' : ''}. Votre liste d'envies devient visible des autres invités, et vous voyez la leur.`}
      </p>
      <Notice>{err}</Notice>
      <div className="row gap wrap">
        <button className="btn btn-primary" disabled={busy} onClick={claim}><Icon name="check" size={16} /> {info.in_draw ? 'Voir mon tirage' : 'Rejoindre l\'événement'}</button>
        <Link className="btn btn-ghost" to="/">Plus tard</Link>
      </div>
    </div>
  )
}
