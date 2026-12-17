import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { PersonDot } from '../components/ListPills'
import { formatAge, kidShownIn } from '../lib/kids'
import { useAuth } from '../lib/auth'
import { supabase, errMsg } from '../lib/supabase'
import { formatDateShort, todayISO } from '../lib/format'
import type { Claim, Item, Wishlist } from '../lib/types'
import { IconButton, Notice, Spinner } from '../components/ui'
import { useConfirm } from '../components/Confirm'
import Icon from '../components/Icon'
import { GiftCard, GiftCollection, GiftRow, ViewBar } from '../components/GiftTable'
import GroupRow, { GroupSection } from '../components/GroupRow'
import { sortItems, useViewPrefs } from '../lib/view'
import { groupTree } from '../lib/groups'
import ClaimDateModal from '../components/ClaimDateModal'
import PriceModal from '../components/PriceModal'
import Modal from '../components/Modal'
import GroupGiftForm from '../components/GroupGiftForm'
import type { GGSeed } from '../lib/groupGifts'

interface CommonEvent { id: string; name: string; event_date: string }

export default function ListView() {
  const { id } = useParams()
  const nav = useNavigate()
  const loc = useLocation()
  const cameIn = loc.key !== 'default' // arrivé depuis une autre page du site
  const goBack = () => (cameIn ? nav(-1) : nav('/listes'))
  // « < » flottant quand le bouton Retour du haut n'est plus visible
  const backRef = useRef<HTMLButtonElement>(null)
  const [showBack, setShowBack] = useState(false)
  useEffect(() => {
    const el = backRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setShowBack(!e.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  })
  const { session } = useAuth()
  const confirm = useConfirm()
  const me = session!.user.id
  const [list, setList] = useState<Wishlist | null>(null)
  const [owner, setOwner] = useState('')
  const [managers, setManagers] = useState<string[]>([])   // liste d'enfant : ses parents (propriétaire et co-parents)
  const [keeper, setKeeper] = useState('')   // liste d'enfant : le parent qui la tient
  const [items, setItems] = useState<Item[]>([])
  const [claims, setClaims] = useState<Record<string, Claim>>({})
  const [events, setEvents] = useState<CommonEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [claimingId, setClaimingId] = useState<string | null>(null)
  const [choice, setChoice] = useState('custom')
  const [customDate, setCustomDate] = useState('')
  const discreet = false   // option « discret » mise en pause (la base la gère toujours)
  const [stage, setStage] = useState<'later' | 'done'>('later')   // « Je vais l'acheter » ou « Déjà acheté »
  const [paid, setPaid] = useState('')                             // prix payé, facultatif, si l'envie n'a pas de prix
  const [pricing, setPricing] = useState<Item | null>(null)        // « C'est acheté » sur une envie sans prix
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<Set<string>>(new Set())
  const [copyMsg, setCopyMsg] = useState('')
  const [editClaim, setEditClaim] = useState<Item | null>(null)
  const [ggSeed, setGgSeed] = useState<GGSeed | null>(null)
  // Après un achat : inviter à créer (ou partager) sa propre liste — moteur de bouche-à-oreille
  const [nudge, setNudge] = useState<{ title: string; empty: boolean; sees: boolean } | null>(null)
  const [prefs, setPrefs, cycleSort] = useViewPrefs()

  const load = useCallback(async () => {
    const { data: l } = await supabase.from('wishlists').select('*').eq('id', id!).maybeSingle()
    if (!l) { setList(null); setLoading(false); return }
    const wl = l as Wishlist
    setList(wl)
    const [p, it, cl, ev, ov, kp] = await Promise.all([
      supabase.from('profiles').select('display_name').eq('id', wl.owner_id).maybeSingle(),
      supabase.from('items').select('*').eq('list_id', wl.id).order('created_at'),
      supabase.from('item_claims').select('*'),
      supabase.from('events').select('id,name,event_date,event_members(user_id)'),
      wl.child_name ? supabase.from('event_child_lists').select('event_id,list_id,shown').eq('list_id', wl.id) : Promise.resolve({ data: [] }),
      wl.child_name ? supabase.rpc('list_keepers', { p_lists: [wl.id] }) : Promise.resolve({ data: [] }),
    ])
    const ks = ((kp.data as { user_id: string; display_name: string }[] | null) ?? [])
    const kIds = new Set([wl.owner_id, ...ks.map(k => k.user_id)])
    setManagers([...kIds])
    const parent = (p.data as { display_name: string } | null)?.display_name ?? 'Cette personne'
    setOwner(wl.child_name || parent)
    const kNames = ks.filter(k => k.user_id !== me).map(k => k.display_name)
    setKeeper(wl.child_name ? (kNames.length ? (kNames.length > 1 ? `${kNames.slice(0, -1).join(', ')} et ${kNames[kNames.length - 1]}` : kNames[0]) : parent) : '')
    setItems((it.data as Item[]) ?? [])
    const ids = new Set(((it.data as Item[]) ?? []).map(i => i.id))
    setClaims(Object.fromEntries(((cl.data as Claim[]) ?? []).filter(c => ids.has(c.item_id)).map(c => [c.item_id, c])))
    const common = ((ev.data as unknown as (CommonEvent & { event_members: { user_id: string }[] })[]) ?? [])
      .filter(e => e.event_members.some(m => (wl.child_name ? kIds.has(m.user_id) : m.user_id === wl.owner_id)) && kidShownIn(wl, e.id, (ov.data as { event_id: string; list_id: string; shown: boolean }[]) ?? []))
      .sort((a, b) => a.event_date.localeCompare(b.event_date))
    setEvents(common)
    setLoading(false)
  }, [id])

  useEffect(() => { load() }, [load])

  const startClaim = (itemId: string) => {
    setClaimingId(itemId)
    // pas de date par défaut : sans événement à venir, la personne choisit elle-même la date de remise
    // (sinon un cadeau acheté aujourd'hui serait dévoilé dès demain)
    const upcoming = events.find(e => e.event_date >= todayISO())
    setChoice(upcoming ? upcoming.id : 'custom')
    setCustomDate('')
    setStage('later'); setPaid('')
  }

  const confirmClaim = async () => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('claim_item', {
      p_item: claimingId,
      p_event: choice === 'custom' ? null : choice,
      p_reveal: choice === 'custom' ? customDate : null,
      p_discreet: discreet,
    })
    setBusy(false)
    if (error) { setErr(errMsg(error)); load(); return }
    const claimed = items.find(i => i.id === claimingId)
    const price = paid.trim() ? Number(paid.replace(',', '.')) : null
    if (stage === 'later' || (price !== null && Number.isFinite(price) && price >= 0)) {
      const { error: be } = await supabase.rpc('set_claim_bought', { p_item: claimingId, p_bought: stage === 'done', p_price: stage === 'done' ? price : null })
      if (be) setErr(errMsg(be))
    }
    setClaimingId(null)
    load()
    // Ma propre liste est-elle vide ? (la mienne, pas celles de mes enfants)
    const { data: mine } = await supabase.from('wishlists').select('id').eq('owner_id', me).is('child_name', null).maybeSingle()
    let empty = true
    if (mine) {
      const { count } = await supabase.from('items').select('id', { count: 'exact', head: true }).eq('list_id', (mine as { id: string }).id)
      empty = !count
    }
    // la personne voit-elle déjà ma liste ? (nous sommes dans un même événement : elle voit ma liste)
    let sees = false
    if (mine && !list?.child_name && list?.owner_id) {
      const { count } = await supabase.from('event_members').select('event_id', { count: 'exact', head: true }).eq('user_id', list.owner_id)
      sees = Boolean(count)
    }
    setNudge({ title: claimed?.title ?? '', empty, sees })
  }

  /** Copie l'idée d'un proche dans MA liste (titre, lien, détails, prix, image) */
  const copyIdea = async (it: Item) => {
    setErr(''); setCopyMsg('')
    if (!(await confirm({ title: 'Copier dans votre liste ?', message: `« ${it.title} » sera ajouté à votre propre liste d'envies. La liste de ${owner || 'cette personne'} ne change pas.`, confirmLabel: 'Copier dans ma liste' }))) return
    const { data, error } = await supabase.rpc('ensure_my_list')
    if (error) { setErr(errMsg(error)); return }
    const mine = (Array.isArray(data) ? data[0] : data) as Wishlist
    const { data: existing } = await supabase.from('items').select('id,title,url').eq('list_id', mine.id)
    const norm = (t: string) => t.trim().toLowerCase()
    const dup = ((existing as { id: string; title: string; url: string | null }[]) ?? [])
      .some(x => (it.url && x.url === it.url) || norm(x.title) === norm(it.title))
    if (dup && !(await confirm({ title: 'Déjà dans votre liste', message: 'Une envie identique ou très proche figure déjà dans votre liste. L\'ajouter quand même ?', confirmLabel: 'Ajouter quand même' }))) return
    const { error: ie } = await supabase.from('items').insert({
      list_id: mine.id, title: it.title, url: it.url, details: it.details, price: it.price, image_url: it.image_url,
    })
    if (ie) { setErr(errMsg(ie)); return }
    setCopied(prev => new Set(prev).add(it.id))
    setCopyMsg(`« ${it.title} » a été ajouté à votre liste.`)
  }

  /** Copie un groupe entier (et ses éléments) dans MA liste */
  const copyGroup = async (g: Item, ks: Item[]) => {
    setErr(''); setCopyMsg('')
    if (!(await confirm({ title: 'Copier ce groupe dans votre liste ?', message: `Le groupe « ${g.title} » et ${ks.length > 1 ? `ses ${ks.length} éléments seront ajoutés` : ks.length ? 'son élément sera ajouté' : 'sera ajouté'} à votre propre liste d'envies. La liste de ${owner || 'cette personne'} ne change pas.`, confirmLabel: ks.length > 1 ? `Copier les ${ks.length} éléments` : 'Copier dans ma liste' }))) return
    const { data, error } = await supabase.rpc('ensure_my_list')
    if (error) { setErr(errMsg(error)); return }
    const mine = (Array.isArray(data) ? data[0] : data) as Wishlist
    const { data: existing } = await supabase.from('items').select('title,is_group').eq('list_id', mine.id)
    const norm = (t: string) => t.trim().toLowerCase()
    const dup = ((existing as { title: string; is_group: boolean }[]) ?? []).some(x => x.is_group && norm(x.title) === norm(g.title))
    if (dup && !(await confirm({ title: 'Déjà dans votre liste', message: 'Un groupe du même nom figure déjà dans votre liste. L\'ajouter quand même ?', confirmLabel: 'Ajouter quand même' }))) return
    const { data: ng, error: ge } = await supabase.from('items').insert({
      list_id: mine.id, title: g.title, details: g.details, is_group: true, pick_one: g.pick_one,
    }).select('id').single()
    if (ge) { setErr(errMsg(ge)); return }
    if (ks.length) {
      const { error: ke } = await supabase.from('items').insert(ks.map(k => ({
        list_id: mine.id, parent_id: (ng as { id: string }).id, title: k.title, url: k.url, details: k.details, price: k.price, image_url: k.image_url,
      })))
      if (ke) { setErr(errMsg(ke)); return }
    }
    setCopied(prev => new Set(prev).add(g.id))
    setCopyMsg(`Le groupe « ${g.title} » (${ks.length} élément${ks.length > 1 ? 's' : ''}) a été ajouté à votre liste.`)
  }

  const markBought = async (itemId: string, price: number | null) => {
    setPricing(null)
    const { error } = await supabase.rpc('set_claim_bought', { p_item: itemId, p_bought: true, p_price: price })
    if (error) setErr(errMsg(error)); else load()
  }

  const unclaim = async (itemId: string) => {
    const { error } = await supabase.from('item_claims').delete().eq('item_id', itemId)
    if (error) setErr(errMsg(error)); else load()
  }

  if (loading) return <Spinner />
  if (!list) return <Notice>Liste introuvable, ou vous n'y avez pas accès. Demandez le lien de partage à la personne.</Notice>
  if (list.owner_id === me && !list.child_name) return <Navigate to="/" replace />
  const myKid = list.owner_id === me || (!!list.child_name && managers.includes(me))   // liste de mon enfant : je vois et marque les achats ici

  const { tops, kids } = groupTree(items)
  const gallery = prefs.view === 'gallery'
  const Row = gallery ? GiftCard : GiftRow
  const Group = gallery ? GroupSection : GroupRow
  // statut pour le tri : 0 = à offrir, 1 = pris ; un groupe vaut la part de ses éléments pris
  const statusOf = (it: Item): number => {
    if (!it.is_group) return claims[it.id] ? 1 : 0
    const ks = kids[it.id] ?? []
    return ks.length ? ks.filter(k => claims[k.id]).length / ks.length : 0
  }
  const sortedTops = sortItems(tops, prefs, g => kids[g.id] ?? [], statusOf)
  const sortedKids = (g: Item) => sortItems(kids[g.id] ?? [], prefs, () => [], statusOf)
  const row = (it: Item, group?: Item) => {
    const c = claims[it.id]
    const gg = c?.group_gift_id ?? null
    const mine = c?.claimed_by === me && !gg
    const groupTaken = Boolean(group?.pick_one && (kids[group.id] ?? []).some(k => claims[k.id]))
    const obsolete = groupTaken && !c          // un autre élément du groupe a déjà été pris
    return (
      <Row
        key={it.id}
        item={it}
        kid={Boolean(group)}
        dim={obsolete}
        highlight={Boolean(c)}
        ribbon={c && !gg && c.bought === false ? (mine ? 'À acheter' : 'Réservé') : 'Acheté'}
        status={gg
          ? <span className="chip chip-ok"><Icon name="users" size={13} /><span className="ell">Cadeau commun</span></span>
          : mine && c.bought === false
          ? <span className="chip chip-todo"><Icon name="clock" size={13} /><span className="ell">Vous · à acheter</span></span>
          : mine
          ? <span className="chip chip-ok"><Icon name="check" size={13} /><span className="ell">Vous · acheté</span></span>
          : c
          ? <span className="chip chip-ok"><Icon name="check" size={13} /><span className="ell">{c.bought === false ? 'Réservé' : 'Acheté'}</span></span>
          : obsolete ? <span className="chip chip-quiet">Plus nécessaire</span> : <span className="chip">À offrir</span>}
        actions={<>
          {!c && !obsolete && claimingId !== it.id && <button className="btn btn-sm" onClick={() => startClaim(it.id)}>Je l'offre</button>}
          {mine && c.bought === false && <button className="btn btn-sm" onClick={() => (it.price === null ? setPricing(it) : markBought(it.id, null))}>C'est acheté</button>}
          {!c && !obsolete && !it.is_group && claimingId !== it.id && <IconButton icon="users" label="Offrir à plusieurs (cadeau commun)" onClick={() => setGgSeed({
            itemId: it.id, title: it.title, url: it.url, image: it.image_url, price: it.price === null ? null : Number(it.price), recipientName: owner, recipientId: list.child_name ? null : list.owner_id, recipientKid: list.child_name ? list.id : null,
            eventId: events.find(e => e.event_date >= todayISO())?.id ?? null, giveOn: events.find(e => e.event_date >= todayISO())?.event_date ?? null,
          })} />}
          {gg && c?.claimed_by === me && <Link to={`/commun/${gg}`} className="btn btn-sm">Suivi</Link>}
          {mine && <IconButton icon="pencil" label={c?.bought === false ? 'Modifier la date de remise' : 'Modifier le prix ou la date'} onClick={() => setEditClaim(it)} />}
          {mine && <IconButton icon="x" label="Annuler mon achat" danger onClick={() => unclaim(it.id)} />}
          {!obsolete && <IconButton icon={copied.has(it.id) ? 'check' : 'copy'} label={copied.has(it.id) ? 'Ajouté à votre liste' : 'Copier cette idée dans ma liste'} onClick={() => copyIdea(it)} />}
        </>}
      >
      </Row>
    )
  }
  const revealDate = choice === 'custom' ? customDate : events.find(e => e.id === choice)?.event_date
  const claimIt = claimingId ? [...items, ...Object.values(kids).flat()].find(i => i.id === claimingId) : undefined
  const group = claimIt ? items.find(g => (kids[g.id] ?? []).some(k => k.id === claimIt.id)) : undefined
  const claimModal = claimIt && ((it: Item) => (
    <Modal title={`Je l'offre : ${it.title.length > 60 ? it.title.slice(0, 57) + '…' : it.title}`} onClose={() => setClaimingId(null)}>
          <div className="claimbox stack">
            <div className="seg" role="radiogroup" aria-label="Où en êtes-vous ?" style={{ margin: 0 }}>
              <button type="button" role="radio" aria-checked={stage === 'later'} className={stage === 'later' ? 'on' : ''} onClick={() => setStage('later')}>Je vais l'acheter</button>
              <button type="button" role="radio" aria-checked={stage === 'done'} className={stage === 'done' ? 'on' : ''} onClick={() => setStage('done')}>Déjà acheté</button>
            </div>
            {stage === 'done' && it.price === null && (
              <label className="small">Prix payé (facultatif, pour votre budget)
                <span className="price-in"><input inputMode="decimal" value={paid} onChange={e => setPaid(e.target.value)} placeholder="Ex. 24,90" aria-label="Prix payé en euros" /> €</span>
              </label>
            )}
            {stage === 'later' && <p className="small muted" style={{ margin: 0 }}>Personne d'autre ne pourra plus la prendre. Vous la retrouverez dans « À offrir », et on vous rappellera de l'acheter avant la date de remise.</p>}
            <strong className="small">Pour quelle occasion ?</strong>
            {events.filter(e => e.event_date >= todayISO()).map(e => (
              <label key={e.id} className="radio">
                <input type="radio" name="occ" checked={choice === e.id} onChange={() => setChoice(e.id)} />
                {e.name} <span className="muted">· {formatDateShort(e.event_date)}</span>
              </label>
            ))}
            <label className="radio">
              <input type="radio" name="occ" checked={choice === 'custom'} onChange={() => setChoice('custom')} />
              Autre date de remise
            </label>
            {choice === 'custom' && (
              <input type="date" value={customDate} min={todayISO()} onChange={e => setCustomDate(e.target.value)} aria-label="Date de remise" />
            )}
            {revealDate && revealDate <= todayISO() && <p className="small" style={{ margin: 0, color: '#b45309' }}>Attention : avec une remise aujourd'hui, {myKid || keeper ? 'le cadeau' : owner} {myKid || keeper ? 'apparaîtra comme reçu' : 'verra ce cadeau'} dès demain.</p>}
            <p className="small muted">
              {!revealDate ? 'Indiquez la date à laquelle vous offrirez ce cadeau : la personne ne le verra qu\'à partir du lendemain.' : myKid ? `Vos proches verront que c'est acheté ; remise prévue le ${revealDate ? formatDateShort(revealDate) : '…'}.` : keeper ? `${keeper} verra votre achat (pour éviter les doublons) ; remise prévue le ${revealDate ? formatDateShort(revealDate) : '…'}.` : `${owner} ne verra l'achat qu'à partir du lendemain du ${revealDate ? formatDateShort(revealDate) : '…'}.`}
              {group?.pick_one && ' Les autres options du groupe seront alors marquées « plus nécessaire ».'}
            </p>
            <div className="row">
              <button className="btn btn-primary" disabled={busy || !choice || (choice === 'custom' && !customDate)} onClick={confirmClaim}>Confirmer</button>
              <button className="btn btn-ghost" onClick={() => setClaimingId(null)}>Annuler</button>
            </div>
          </div>
    </Modal>
  ))(claimIt)
  const pricingModal = pricing && <PriceModal title={pricing.title} onClose={() => setPricing(null)} onDone={p => markBought(pricing.id, p)} />

  return (
    <div>
      {showBack && <button type="button" className="fab fab-back" onClick={goBack} aria-label={cameIn ? 'Retour' : 'Mes proches'} title={cameIn ? 'Retour' : 'Mes proches'}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg></button>}
      <button type="button" className="back-btn" ref={backRef} onClick={goBack}><span aria-hidden="true">←</span> {cameIn ? 'Retour' : 'Mes proches'}</button>
      <div className="row gap" style={{ alignItems: 'center', marginBottom: '.4rem' }}>
        {keeper && <PersonDot name={owner} color={list.child_color ?? 'corail'} size={48} />}
        <div className="title-block">
          <h1 style={{ margin: 0 }}>La liste d'envies de {owner}</h1>
          {keeper && <p className="muted title-sub">{list.child_age ? `${formatAge(list.child_age)} · ` : ''}{myKid ? (list.managed_kind === 'proche' ? 'liste gérée par vous' : 'votre enfant') : `liste tenue par ${keeper}`}</p>}
        </div>
      </div>
      <p className="muted">{myKid
        ? <>Ici, vous voyez ce que vos proches ont acheté et pouvez marquer vos propres achats. Dans <Link to={`/?liste=${list.id}`}>Ma liste</Link>, les achats restent cachés : vous pouvez la remplir avec {owner} sans rien dévoiler.</>
        : keeper
        ? `${owner} ne voit pas ce site. ${keeper} voit ce qui est acheté, pour éviter les doublons.`
        : `${owner} ne voit pas ce que vous marquez comme acheté, avant le lendemain de la date de remise.`}</p>
      <Notice>{err}</Notice>
      {copyMsg && <Notice kind="ok">{copyMsg} <Link to="/">Voir ma liste</Link></Notice>}
      {nudge && (
        <div className="notice notice-ok nudge" role="status" data-testid="apres-achat">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: '.5rem' }}>
            <div className="stack" style={{ gap: '.35rem' }}>
              <strong>{nudge.title ? `C'est noté pour « ${nudge.title} ».` : `C'est noté.`} {myKid || keeper ? '' : `${owner} n'en saura rien.`}</strong>
              {!nudge.empty && nudge.sees ? null : nudge.empty
                ? <span>Et vous, qu'est-ce qui vous ferait plaisir ? Créez votre liste en une minute : vos proches éviteront eux aussi les doublons.</span>
                : <span>Votre liste est prête : partagez-la à {myKid || keeper ? 'vos proches' : owner}, pour que la surprise marche dans les deux sens.</span>}
              {!(!nudge.empty && nudge.sees) && <div className="row" style={{ gap: '.5rem' }}>
                {nudge.empty
                  ? <Link className="btn btn-primary btn-sm" to="/?add=1">Ajouter ma première envie</Link>
                  : <Link className="btn btn-primary btn-sm" to="/">Partager ma liste</Link>}
              </div>}
            </div>
            <IconButton icon="x" label="Fermer" onClick={() => setNudge(null)} />
          </div>
        </div>
      )}
      {items.length === 0 && <p className="muted">Cette liste est encore vide.</p>}
      {ggSeed && <GroupGiftForm seed={ggSeed} onClose={() => setGgSeed(null)} />}
      {pricingModal}
      {claimModal}
      {editClaim && claims[editClaim.id] && (
        <ClaimDateModal itemId={editClaim.id} title={editClaim.title} ownerId={list.owner_id} ownerName={owner}
          eventId={claims[editClaim.id].event_id} revealOn={claims[editClaim.id].reveal_on} discreet={claims[editClaim.id].discreet}
          price={claims[editClaim.id].bought === false ? undefined : { paid: claims[editClaim.id].paid_price == null ? null : Number(claims[editClaim.id].paid_price), list: editClaim.price === null ? null : Number(editClaim.price) }}
          onClose={() => setEditClaim(null)} onSaved={() => { setEditClaim(null); load() }} />
      )}

      {items.length > 0 && <ViewBar prefs={prefs} onChange={setPrefs} left={<span className="muted small">{tops.length} envie{tops.length > 1 ? 's' : ''}</span>} />}
      {items.length > 0 && (
        <GiftCollection view={prefs.view} prefs={prefs} onSort={cycleSort} statusLabel="Achat">
          {sortedTops.map(it => {
            if (it.is_group) {
              const ks = sortedKids(it)
              const taken = ks.filter(k => claims[k.id]).length
              // « un seul à choisir » : dès qu'un élément est pris, le groupe se présente comme un objet acheté
              const pick = it.pick_one ? ks.map(k => claims[k.id]).find(Boolean) : undefined
              const pickGg = pick?.group_gift_id ?? null
              const pickMine = pick?.claimed_by === me && !pickGg
              const pickLabel = !pick ? '' : pickGg ? 'Cadeau commun' : pick.bought === false ? (pickMine ? 'Vous · à acheter' : 'Réservé') : pickMine ? 'Vous · acheté' : 'Acheté'
              return (
                <Group
                  key={it.id}
                  group={it}
                  kids={ks}
                  image={it.image_url ?? ks.find(k => k.image_url)?.image_url ?? null}
                  defaultOpen={ks.some(k => k.id === claimingId)}
                  favorite={Boolean(it.is_favorite || ks.some(k => k.is_favorite))}
                  highlight={Boolean(pick)}
                  ribbon={pick && !pickGg && pick.bought === false ? (pickMine ? 'À acheter' : 'Réservé') : 'Acheté'}
                  status={it.pick_one
                    ? (pick ? <span className={`chip ${pickMine && pick.bought === false ? 'chip-todo' : 'chip-ok'}`}><Icon name={pickGg ? 'users' : pickMine && pick.bought === false ? 'clock' : 'check'} size={13} /><span className="ell">{pickLabel}</span></span> : <span className="chip">À choisir</span>)
                    : <span className={`chip ${taken === ks.length && ks.length > 0 ? 'chip-ok' : ''}`}>{taken} sur {ks.length} achetés</span>}
                  actions={<IconButton icon={copied.has(it.id) ? 'check' : 'copy'} label={copied.has(it.id) ? 'Groupe ajouté à votre liste' : 'Copier ce groupe dans ma liste'} onClick={() => copyGroup(it, ks)} />}
                  renderKid={k => row(k, it)}
                />
              )
            }
            return row(it)
          })}
        </GiftCollection>
      )}
    </div>
  )
}
