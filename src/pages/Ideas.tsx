import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { parsePrice } from '../lib/price'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { buildLink, safeUrl, useAffiliates } from '../lib/affiliate'
import { lastListId, rememberList } from '../lib/kids'
import type { Item, Wishlist } from '../lib/types'
import Modal from '../components/Modal'
import { ItemForm, NEW_GROUP, type Draft, type Target } from './MyList'
import { Notice, Spinner } from '../components/ui'
import '../ideas.css'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string

/* Onglet « Idées » : les mêmes sélections que les pages publiques /idees/ (données /idees/data.json),
   avec le même mur de photos, plus le trouveur d'idées sur mesure (fonction gift-ideas). */

interface Idea { name: string; text: string; url: string; shop: string; image: string | null; popular?: boolean; age?: string | null; price?: number | null; rating?: number | null; reviews?: number | null }
interface Guide { slug: string; kicker: string; title: string; summary: string; intro: string; sections: { title: string; sub: string; items: Idea[] }[] }
type Product = { title: string; url: string; image: string | null; price: number | null; shop: string; rating?: number | null; reviews?: number | null }
/** product : undefined = produit encore en recherche (affichage en flux), null = pas de produit trouvé */
interface FinderResult { title: string; why: string; searchUrl: string; source: 'ia' | 'selection'; product?: Product | null; dropped?: boolean }

let cache: Guide[] | null = null
function useGuides() {
  const [guides, setGuides] = useState<Guide[] | null>(cache)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (cache) return
    fetch('/idees/data.json').then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
      .then(d => { cache = d.guides as Guide[]; setGuides(cache) })
      .catch(() => setErr('Impossible de charger les idées pour le moment.'))
  }, [])
  return { guides, err }
}

const enc = encodeURIComponent
/** Ouvre le formulaire d'ajout de « Ma liste » pré-rempli (choix de la liste, y compris celles des enfants) */
function addHref(it: { url: string; name: string; image: string | null; price?: number | null }) {
  return `/?add=1&u=${enc(it.url)}&t=${enc(it.name.slice(0, 200))}${it.image ? '&i=' + enc(it.image) : ''}${it.price ? '&p=' + enc(String(it.price)) : ''}`
}

/* ---------- Ajout à une liste sans quitter la page ---------- */
type Prefer = 'me' | 'child'
interface AddApi { open: (it: Idea, prefer?: Prefer) => void; added: Record<string, string> }
const AddCtx = createContext<AddApi | null>(null)

/** Fenêtre d'ajout (le même formulaire que « Ma liste », avec le choix de la liste) ouverte par-dessus la page Idées */
function QuickAdd({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<{ it: Idea; prefer?: Prefer } | null>(null)
  const [lists, setLists] = useState<Wishlist[] | null>(null)
  const [groups, setGroups] = useState<Item[]>([])
  const [added, setAdded] = useState<Record<string, string>>({})   // lien du produit → liste où il a été ajouté
  const [toast, setToast] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(''), 6000); return () => window.clearTimeout(t) }, [toast])

  const loadLists = async () => {
    if (lists) return
    const { data, error } = await supabase.rpc('ensure_my_list')
    if (error) { setErr(errMsg(error)); return }
    const mine = (Array.isArray(data) ? data[0] : data) as Wishlist
    const [{ data: k }, { data: g }] = await Promise.all([
      supabase.rpc('my_child_lists'),
      supabase.from('items').select('*').eq('list_id', mine.id).eq('is_group', true).order('title'),
    ])
    setGroups((g as Item[]) ?? [])
    setLists([mine, ...((k as Wishlist[]) ?? [])])
  }
  const open = (it: Idea, prefer?: Prefer) => { setErr(''); setReq({ it, prefer }); loadLists() }
  const close = () => setReq(null)

  const mine = lists?.[0]
  const kids = lists?.slice(1) ?? []
  const last = lastListId()
  // liste proposée : celle d'un enfant pour « Pour un enfant », la mienne pour « Pour ma liste », sinon la dernière utilisée
  const initialTarget = !mine ? undefined
    : req?.prefer === 'child' ? (kids.find(l => l.id === last) ?? kids[0] ?? mine).id
    : req?.prefer === 'me' ? mine.id
    : (lists!.find(l => l.id === last) ?? mine).id
  const targets: Target[] | undefined = lists && lists.length > 1
    ? lists.map(l => ({ id: l.id, name: l.child_name || 'Moi', color: l.child_color ?? null, kid: !!l.child_name }))
    : undefined

  const submit = async (d: Draft): Promise<string | null> => {
    if (!mine || !req) return 'Liste introuvable.'
    const dest = d.listId ?? mine.id
    let parent: string | null = d.groupId || null
    if (d.groupId === NEW_GROUP) {
      const { data, error } = await supabase.from('items').insert({ list_id: dest, title: d.newGroup.trim(), is_group: true, pick_one: d.newPickOne }).select('id').single()
      if (error) return errMsg(error)
      parent = (data as { id: string }).id
    }
    const { error } = await supabase.from('items').insert({
      list_id: dest, parent_id: parent, title: d.title.trim(),
      url: d.url.trim() ? safeUrl(d.url)!.toString() : null, details: d.details.trim() || null,
      price: parsePrice(d.price) ?? null, image_url: d.image && safeUrl(d.image) ? d.image : null,
    })
    if (error) return errMsg(error)
    rememberList(dest)
    const l = lists!.find(x => x.id === dest)
    const where = l?.child_name ? `la liste de ${l.child_name}` : 'votre liste'
    setAdded(a => ({ ...a, [req.it.url]: where }))
    setToast(`« ${d.title.trim()} » ajouté à ${where}.`)
    setReq(null)
    return null
  }

  const initial: Draft | null = req ? {
    title: req.it.name.slice(0, 200), url: req.it.url, details: '', price: req.it.price ? String(Math.round(req.it.price * 100) / 100) : '',
    image: req.it.image ?? '', groupId: '', newGroup: '', newPickOne: false,
  } : null

  return (
    <AddCtx.Provider value={{ open, added }}>
      {children}
      {req && initial && (
        <Modal title="Ajouter à une liste" onClose={close}>
          {err ? <Notice>{err}</Notice>
            : !lists ? <Spinner />
            : <ItemForm key={req.it.url} groups={groups} initial={initial} submitLabel="Ajouter" onCancel={close} onSubmit={submit}
                targets={targets} initialTarget={initialTarget} currentListId={mine!.id} />}
        </Modal>
      )}
      {toast && (
        <div className="ideas-toast" role="status" aria-live="polite">
          <span>✓ {toast}</span>
          <Link to="/">Voir ma liste</Link>
          <button type="button" className="icon-btn" aria-label="Fermer" onClick={() => setToast('')}>×</button>
        </div>
      )}
    </AddCtx.Provider>
  )
}

/** Grille de fiches alignées (même hauteur sur une rangée) */
function Wall({ children }: { children: ReactNode }) {
  return <div className="pins">{children}</div>
}

const TILE_COLORS = ['#ffe4dc', '#e3f0ff', '#e8f6e9', '#fff3cf', '#efe6ff', '#ffe6f0']
function Photo({ src, alt, label }: { src: string | null; alt: string; label?: string }) {
  const [broken, setBroken] = useState(false)
  if (!src || broken) {
    if (label) {
      const bg = TILE_COLORS[[...label].reduce((n, c) => n + c.charCodeAt(0), 0) % TILE_COLORS.length]
      return <span className="ph ph-text" style={{ background: bg }} aria-hidden="true"><span>🎁</span>{label}</span>
    }
    return <span className="ph" aria-hidden="true">🎁</span>
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
}

function Pin({ it, canAdd = true, textCover = false, prefer, id, pending = false }: { it: Idea; canAdd?: boolean; textCover?: boolean; prefer?: Prefer; id?: string; pending?: boolean }) {
  const qa = useContext(AddCtx)
  const done = qa?.added[it.url]
  const programs = useAffiliates()
  const link = buildLink(it.url, programs)
  const href = link?.href ?? it.url
  return (
    <article className={`pin${pending ? ' is-pending' : ''}`} id={id}>
      <div className="pin-media">
        <a href={href} target="_blank" rel="sponsored nofollow noopener" tabIndex={-1} aria-hidden="true">{pending ? <span className="ph ph-loading" aria-label="Recherche du produit…" /> : <Photo src={it.image} alt={it.name} label={textCover ? it.name : undefined} />}</a>
        {it.popular && <span className="badge" title="Ajouté par au moins deux comptes I Want This">Dans plusieurs listes</span>}
        {canAdd && (qa
          ? <button type="button" className={`save${done ? ' done' : ''}`} onClick={() => qa.open(it, prefer)} aria-label={done ? `Déjà ajouté à ${done} : ajouter encore` : `Ajouter « ${it.name} » à une liste`}>{done ? '✓ Ajouté' : '+ Ma liste'}</button>
          : <Link className="save" to={addHref(it)} aria-label={`Ajouter « ${it.name} » à ma liste`}>+ Ma liste</Link>)}
      </div>
      <div className="pin-body">
        <h3><a href={href} target="_blank" rel="sponsored nofollow noopener">{it.name}</a></h3>
        <p className="pin-shop">{it.age && <span className="chip">{it.age}</span>}<span>{it.shop}</span>{it.price ? <span>· {Math.round(it.price)} €</span> : null}</p>
        {it.rating ? <p className="pin-rating" title="Note moyenne des acheteurs"><span aria-hidden="true">★</span> {it.rating.toLocaleString('fr-BE', { maximumFractionDigits: 1 })}/5{it.reviews ? <span> · {it.reviews.toLocaleString('fr-BE')} avis</span> : null}</p> : null}
        <p className="pin-text">{it.text}</p>
        <a className="pin-go" href={href} target="_blank" rel="sponsored nofollow noopener">Voir chez {it.shop} <span aria-hidden="true">→</span></a>
      </div>
    </article>
  )
}

function Board({ g }: { g: Guide }) {
  const its = g.sections.flatMap(s => s.items)
  const pics = its.filter(i => i.image).slice(0, 3)
  return (
    <Link className="board" to={`/idees/${g.slug}`}>
      {pics.length >= 3
        ? <div className="collage">{pics.map((p, i) => <span key={p.url} className={`cell b${i}`}><Photo src={p.image} alt="" /></span>)}</div>
        : <div className="collage text-cover"><span>🎁</span><span>Le guide</span></div>}
      <span className="kicker">{g.kicker}</span>
      <strong>{g.title}</strong>
      <span className="board-sum">{g.summary}</span>
      <span className="count">{its.length ? `${its.length} idées` : 'À lire'}</span>
    </Link>
  )
}

/* ---------- Trouveur d'idées sur mesure ---------- */
type Who = 'me' | 'child' | 'other'
interface Ask { who: Who; age: string; gender: 'h' | 'f' | 'x'; relation: string; likes: string; budget: string }
const emptyAsk: Ask = { who: 'me', age: '', gender: 'x', relation: '', likes: '', budget: '' }

/* Mémorisé sur cet appareil seulement (localStorage), pour chaque cas « moi / enfant / offrir » :
   âge, sexe (et « qui ? » pour offrir), plus le dernier choix et le budget. Jamais les goûts décrits. */
type Person = { age: string; gender: Ask['gender']; relation: string }
interface Saved { who: Who; budget: string; people: Partial<Record<Who, Person>> }
const SAVE_KEY = 'iwt.finder.v2'
const OLD_KEY = 'iwt.finder'
function loadSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Saved | null
    if (v?.people) return v
    // ancienne version : tout le formulaire (goûts compris) était gardé ; on ne reprend que l'âge, le sexe et le budget
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? 'null') as Partial<Ask> | null
    localStorage.removeItem(OLD_KEY)
    if (old) {
      const who: Who = old.who === 'child' || old.who === 'other' ? old.who : 'me'
      return { who, budget: old.budget ?? '', people: { [who]: { age: old.age ?? '', gender: old.gender ?? 'x', relation: old.relation ?? '' } } }
    }
  } catch { /* ignore */ }
  return { who: 'me', budget: '', people: {} }
}
/** Catégories proposées (sélection multiple, facultative) */
const CATS_ADULT = ['Cuisine', 'Sport', 'Vélo', 'Plein air', 'Musique', 'Lecture', 'Jeux de société', 'Jeux vidéo', 'Tech et gadgets', 'Photo', 'Bricolage', 'Jardin', 'Maison et déco', 'Mode et accessoires', 'Beauté et bien-être', 'Voyage', 'Café et thé', 'Créatif']
const CATS_KID = ['Jeux de société', 'Construction', 'Livres et BD', 'Créatif', 'Sport et plein air', 'Déguisements', 'Peluches et poupées', 'Voitures et circuits', 'Sciences', 'Musique', 'Puzzles', 'Animaux', 'Jeux vidéo']
const MAX_CATS = 5

const askFrom = (s: Saved, who: Who, likes = ''): Ask => ({ ...emptyAsk, ...s.people[who], who, budget: s.budget, likes })

function Finder({ open }: { open: boolean }) {
  const [saved] = useState(loadSaved)
  const [ask, setAsk] = useState<Ask>(() => askFrom(saved, saved.who))
  // à chaque changement : retenir l'âge, le sexe, « qui ? » du cas en cours, le cas choisi et le budget
  useEffect(() => {
    saved.who = ask.who; saved.budget = ask.budget
    saved.people[ask.who] = { age: ask.age, gender: ask.gender, relation: ask.relation }
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(saved)) } catch { /* ignore */ }
  }, [saved, ask.who, ask.age, ask.gender, ask.relation, ask.budget])
  const [cats, setCats] = useState<string[]>([])
  // les catégories d'enfant et d'adulte ne sont pas les mêmes : on repart de zéro en changeant de cas
  const choose = (who: Who) => { if ((who === 'child') !== (ask.who === 'child')) setCats([]); setAsk(a => a.who === who ? a : askFrom(saved, who, a.likes)) }
  const toggleCat = (c: string) => setCats(cs => cs.includes(c) ? cs.filter(x => x !== c) : cs.length >= MAX_CATS ? cs : [...cs, c])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [warn, setWarn] = useState('')
  const [results, setResults] = useState<FinderResult[]>([])
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (open) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [open])
  const set = <K extends keyof Ask>(k: K, v: Ask[K]) => setAsk(a => ({ ...a, [k]: v }))
  const kid = ask.who === 'child'

  const key = (t: string) => t.toLowerCase().trim()
  /** Réponse en flux : chaque idée s'affiche dès qu'elle est écrite, puis sa photo et son prix arrivent */
  const run = async (more = false) => {
    setBusy(true); setErr(''); setWarn('')
    const base = more ? results.length : 0
    const shown = new Set(more ? results.map(r => key(r.title)) : [])
    if (!more) setResults([])
    const pos = new Map<number, number>()   // n° d'idée envoyé par le serveur → place dans la liste affichée
    let added = 0
    let kept = 0   // idées reliées à un vrai produit
    const fail = (msg: string) => { setErr(msg); setBusy(false) }
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`${SUPABASE_URL}/functions/v1/gift-ideas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${session?.access_token ?? SUPABASE_KEY}` },
        body: JSON.stringify({ ...ask, categories: cats, age: ask.age ? Number(ask.age) : null, exclude: more ? results.map(r => r.title) : [], stream: true }),
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null) as { error?: string } | null
        return fail(j?.error ?? `La recherche n'a pas abouti (erreur ${res.status}). Réessayez dans un instant.`)
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      const handle = (o: { type: string; i?: number; title?: string; why?: string; searchUrl?: string; product?: Product | null; results?: FinderResult[]; warning?: string }) => {
        if (o.type === 'idea' && o.title) {
          if (shown.has(key(o.title))) return
          shown.add(key(o.title))
          const at = base + added++
          pos.set(o.i!, at)
          setResults(r => [...r, { title: o.title!, why: o.why ?? '', searchUrl: o.searchUrl ?? '', source: 'ia', product: undefined }])
          // la première nouvelle idée arrive : on l'amène à l'écran
          if (added === 1) window.setTimeout(() => document.getElementById(`idee-${at}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
        } else if (o.type === 'product') {
          const at = pos.get(o.i!)
          // pas de vrai produit trouvé : l'idée est retirée (jamais de lien vers une page de recherche)
          if (at !== undefined && o.product) kept++
          if (at !== undefined) setResults(r => r.map((x, k) => k === at ? (o.product ? { ...x, product: o.product } : { ...x, product: null, dropped: true }) : x))
        } else if (o.type === 'fallback') {
          const list = (o.results ?? []).filter(r => !shown.has(key(r.title)))
          added += list.length
          kept += list.length
          setResults(r => more ? [...r, ...list] : list)
          if (o.warning) setWarn(o.warning)
        } else if (o.type === 'done' && o.warning) setWarn(o.warning)
      }
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let n: number
        while ((n = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1)
          if (line) { try { handle(JSON.parse(line)) } catch { /* ligne illisible : ignorée */ } }
        }
      }
    } catch {
      return fail('Connexion interrompue : réessayez dans un instant.')
    }
    setBusy(false)
    // produits jamais arrivés (coupure) : on affiche l'idée sans produit plutôt qu'un chargement sans fin
    setResults(r => r.map(x => x.product === undefined ? { ...x, product: null, dropped: true } : x))
    if (!kept) setErr(more ? "Plus de nouvelle idée pour cette description : essayez d'autres centres d'intérêt." : "Pas d'idée trouvée avec ces mots : essayez d'autres centres d'intérêt.")
  }
  const submit = (e: FormEvent) => { e.preventDefault(); run(false) }

  return (
    <section className="finder" ref={ref} id="trouver">
      <div className="finder-head">
        <span className="kicker">Idées sur mesure</span>
        <h2>Dites-nous pour qui, nous trouvons les idées</h2>
      </div>
      <form onSubmit={submit} className="finder-form">
        <div className="seg" role="radiogroup" aria-label="Pour qui ?">
          {([['me', 'Pour ma liste'], ['child', 'Pour un enfant'], ['other', 'Pour offrir']] as const).map(([v, l]) => (
            <button type="button" key={v} role="radio" aria-checked={ask.who === v} className={ask.who === v ? 'on' : ''} onClick={() => choose(v)}>{l}</button>
          ))}
        </div>
        <div className="finder-row">
          {ask.who === 'other' && (
            <label>Qui ?<input value={ask.relation} onChange={e => set('relation', e.target.value)} placeholder="Mon frère, une collègue…" maxLength={60} /></label>
          )}
          <label>{ask.who === 'me' ? 'Mon âge' : 'Âge'}<input type="number" min={0} max={110} inputMode="numeric" value={ask.age} onChange={e => set('age', e.target.value)} placeholder={kid ? '7' : '54'} /></label>
          <label>{ask.who === 'me' ? 'Je suis' : kid ? 'C’est' : 'C’est'}
            <select value={ask.gender} onChange={e => set('gender', e.target.value as Ask['gender'])}>
              <option value="x">—</option>
              <option value="h">{kid ? 'un garçon' : 'un homme'}</option>
              <option value="f">{kid ? 'une fille' : 'une femme'}</option>
            </select>
          </label>
          <label>Budget
            <select value={ask.budget} onChange={e => set('budget', e.target.value)}>
              <option value="">Peu importe</option>
              <option value="20">Jusqu’à 20 €</option>
              <option value="50">Jusqu’à 50 €</option>
              <option value="100">Jusqu’à 100 €</option>
              <option value="plus">Plus de 100 €</option>
            </select>
          </label>
        </div>
        <fieldset className="cats">
          <legend>Catégories <span className="opt">· facultatif, jusqu’à {MAX_CATS}</span></legend>
          <div className="cat-list">
            {(kid ? CATS_KID : CATS_ADULT).map(c => (
              <button type="button" key={c} className={cats.includes(c) ? 'on' : ''} aria-pressed={cats.includes(c)} onClick={() => toggleCat(c)}
                disabled={!cats.includes(c) && cats.length >= MAX_CATS}>{c}</button>
            ))}
          </div>
        </fieldset>
        <label className="likes"><span>{ask.who === 'me' ? "J'aime…" : kid ? 'Il ou elle adore…' : 'Il ou elle aime…'} <span className="opt">· facultatif</span></span>
          <textarea rows={2} maxLength={600} value={ask.likes} onChange={e => set('likes', e.target.value)}
            placeholder={kid ? 'Les dinosaures, le foot, dessiner… ou laissez vide pour voir les tendances' : 'Le vélo de route, la cuisine italienne, le jazz… ou laissez vide pour voir les tendances'} />
        </label>
        <div className="row wrap gap">
          <button className="btn btn-primary btn-accent" disabled={busy}>{busy ? 'Recherche…' : !ask.likes.trim() && !cats.length ? 'Voir les tendances' : 'Trouver des idées'}</button>
          <span className="muted small">L’âge et le sexe sont retenus sur cet appareil. Ce que vous décrivez sert seulement à cette recherche et n’est pas enregistré.</span>
        </div>
      </form>
      {err && <Notice>{err}</Notice>}
      {warn && <Notice kind="info">{warn}</Notice>}
      {busy && !results.length && <Spinner label="Nous cherchons des idées…" />}
      {results.length > 0 && (
        <div className="finder-results">
          <Wall>
            {results.map((r, i) => r.dropped ? null : (
              <Pin key={r.title + i} id={`idee-${i}`} canAdd={ask.who !== 'other' && r.product !== undefined} pending={r.product === undefined} prefer={ask.who === 'child' ? 'child' : 'me'} textCover
                it={{ name: r.title, text: r.why, url: r.product?.url ?? r.searchUrl, shop: r.product?.shop ?? 'bol.com',
                  image: r.product?.image ?? null, price: r.product?.price ?? null, rating: r.product?.rating ?? null, reviews: r.product?.reviews ?? null }} />
            ))}
          </Wall>
          <div className="center"><button type="button" className="btn" disabled={busy} onClick={() => run(true)}>{busy ? 'Recherche…' : "D'autres idées"}</button></div>
          <p className="muted small center">Idées proposées automatiquement : vérifiez le produit et l'âge conseillé sur la page du magasin.</p>
        </div>
      )}
    </section>
  )
}

/* ---------- Pages ---------- */
export default function Ideas() {
  return <QuickAdd><IdeasPage /></QuickAdd>
}

function IdeasPage() {
  const { slug } = useParams()
  const [params] = useSearchParams()
  const { guides, err } = useGuides()
  useEffect(() => { window.scrollTo(0, 0) }, [slug])
  if (err) return <Notice>{err}</Notice>
  if (!guides) return <Spinner />

  if (slug) {
    const g = guides.find(x => x.slug === slug)
    if (!g) return <Navigate to="/idees" replace />
    const others = guides.filter(x => x.slug !== slug).slice(0, 4)
    return (
      <div className="ideas">
        <p className="crumbs"><Link to="/idees">Idées cadeaux</Link> › {g.title}</p>
        <header className="ideas-hero">
          <span className="kicker">{g.kicker}</span>
          <h1>{g.title}</h1>
          <p className="lede">{g.intro}</p>
        </header>
        {g.sections.length > 1 && <nav className="chips" aria-label="Rubriques">{g.sections.map(s => <a key={s.title} href={`#${enc(s.title)}`} onClick={e => { e.preventDefault(); document.getElementById(s.title)?.scrollIntoView({ behavior: 'smooth' }) }}>{s.title}</a>)}</nav>}
        {g.sections.map(s => (
          <section key={s.title} id={s.title}>
            <h2>{s.title}</h2>
            {s.sub && <p className="sub">{s.sub}</p>}
            <Wall>{s.items.map(it => <Pin key={it.url} it={it} />)}</Wall>
          </section>
        ))}
        {g.sections.length === 0 && <p><a href={`/idees/${g.slug}/`}>Lire le guide</a></p>}
        <section><h2>D’autres idées</h2><div className="boards">{others.map(o => <Board key={o.slug} g={o} />)}</div></section>
      </div>
    )
  }

  const seen = new Set<string>()
  const popular = guides.flatMap(g => g.sections.flatMap(s => s.items)).filter(it => it.popular && !seen.has(it.url) && seen.add(it.url))
  return (
    <div className="ideas">
      <header className="ideas-hero">
        <span className="kicker">Idées cadeaux</span>
        <h1>Des idées à ajouter à vos listes</h1>
        <p className="lede">Nos sélections tirées des envies des membres, et des idées sur mesure en décrivant la personne.</p>
      </header>
      <Finder open={params.get('trouver') === '1'} />
      <section>
        <h2>Nos sélections</h2>
        <div className="boards">{guides.map(g => <Board key={g.slug} g={g} />)}</div>
      </section>
      {popular.length > 0 && (
        <section>
          <h2>Repérées dans plusieurs listes</h2>
          <p className="sub">Les envies ajoutées par au moins deux comptes différents.</p>
          <Wall>{popular.map(it => <Pin key={it.url} it={it} />)}</Wall>
        </section>
      )}
    </div>
  )
}
