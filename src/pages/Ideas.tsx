import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { buildLink, useAffiliates } from '../lib/affiliate'
import { Notice, Spinner } from '../components/ui'
import '../ideas.css'

/* Onglet « Idées » : les mêmes sélections que les pages publiques /idees/ (données /idees/data.json),
   avec le même mur de photos, plus le trouveur d'idées sur mesure (fonction gift-ideas). */

interface Idea { name: string; text: string; url: string; shop: string; image: string | null; popular?: boolean; age?: string | null; price?: number | null }
interface Guide { slug: string; kicker: string; title: string; summary: string; intro: string; sections: { title: string; sub: string; items: Idea[] }[] }
interface FinderResult { title: string; why: string; searchUrl: string; source: 'ia' | 'selection'; product: { title: string; url: string; image: string | null; price: number | null; shop: string } | null }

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

/** Mur décalé façon Pinterest : chaque fiche occupe autant de rangées de 4 px que sa hauteur */
function Wall({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const g = ref.current
    if (!g) return
    let t = 0
    const lay = () => {
      g.classList.add('masonry')
      const gap = parseFloat(getComputedStyle(g).columnGap) || 14
      g.querySelectorAll<HTMLElement>('.pin').forEach(p => { p.style.gridRowEnd = 'span ' + Math.ceil((p.getBoundingClientRect().height + gap) / 4) })
    }
    const soon = () => { window.clearTimeout(t); t = window.setTimeout(lay, 50) }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(soon) : null
    g.querySelectorAll('.pin').forEach(p => ro?.observe(p))
    window.addEventListener('resize', soon)
    lay()
    return () => { ro?.disconnect(); window.removeEventListener('resize', soon); window.clearTimeout(t) }
  }, [children])
  return <div className="pins" ref={ref}>{children}</div>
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

function Pin({ it, canAdd = true, textCover = false }: { it: Idea; canAdd?: boolean; textCover?: boolean }) {
  const programs = useAffiliates()
  const link = buildLink(it.url, programs)
  const href = link?.href ?? it.url
  return (
    <article className="pin">
      <div className="pin-media">
        <a href={href} target="_blank" rel="sponsored nofollow noopener" tabIndex={-1} aria-hidden="true"><Photo src={it.image} alt={it.name} label={textCover ? it.name : undefined} /></a>
        {it.popular && <span className="badge" title="Ajouté par au moins deux comptes I Want This">Dans plusieurs listes</span>}
        {canAdd && <Link className="save" to={addHref(it)} aria-label={`Ajouter « ${it.name} » à ma liste`}>+ Ma liste</Link>}
      </div>
      <div className="pin-body">
        <h3><a href={href} target="_blank" rel="sponsored nofollow noopener">{it.name}</a></h3>
        <p className="pin-shop">{it.age && <span className="chip">{it.age}</span>}<span>{it.shop}</span>{it.price ? <span>· {Math.round(it.price)} €</span> : null}</p>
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
  const choose = (who: Who) => setAsk(a => a.who === who ? a : askFrom(saved, who, a.likes))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [warn, setWarn] = useState('')
  const [results, setResults] = useState<FinderResult[]>([])
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (open) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [open])
  const set = <K extends keyof Ask>(k: K, v: Ask[K]) => setAsk(a => ({ ...a, [k]: v }))
  const kid = ask.who === 'child'

  const run = async (more = false) => {
    setBusy(true); setErr(''); setWarn('')
    const { data, error } = await supabase.functions.invoke('gift-ideas', {
      body: { ...ask, age: ask.age ? Number(ask.age) : null, exclude: more ? results.map(r => r.title) : [] },
    })
    setBusy(false)
    if (error) {
      let msg = errMsg(error)
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error } catch { /* ignore */ }
      setErr(msg); return
    }
    if (data?.error) { setErr(data.error); return }
    if (data?.warning) setWarn(data.warning)
    const list = (data?.results ?? []) as FinderResult[]
    if (!list.length) setErr("Pas d'idée trouvée avec ces mots : essayez d'autres centres d'intérêt.")
    setResults(r => more ? [...r, ...list] : list)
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
        <label className="likes">{ask.who === 'me' ? "J'aime…" : kid ? 'Il ou elle adore…' : 'Il ou elle aime…'}
          <textarea rows={2} required minLength={3} maxLength={600} value={ask.likes} onChange={e => set('likes', e.target.value)}
            placeholder={kid ? 'Les dinosaures, le foot, dessiner, les histoires du soir…' : 'Le vélo de route, la cuisine italienne, le jazz, bricoler…'} />
        </label>
        <div className="row wrap gap">
          <button className="btn btn-primary btn-accent" disabled={busy}>{busy ? 'Recherche…' : 'Trouver des idées'}</button>
          <span className="muted small">L’âge et le sexe sont retenus sur cet appareil. Ce que vous décrivez sert seulement à cette recherche et n’est pas enregistré.</span>
        </div>
      </form>
      {err && <Notice>{err}</Notice>}
      {warn && <Notice kind="info">{warn}</Notice>}
      {busy && !results.length && <Spinner label="Nous cherchons des idées…" />}
      {results.length > 0 && (
        <div className="finder-results">
          <Wall>
            {results.map((r, i) => (
              <Pin key={r.title + i} canAdd={ask.who !== 'other'} textCover
                it={{ name: r.title, text: r.why, url: r.product?.url ?? r.searchUrl, shop: r.product?.shop ?? 'bol.com',
                  image: r.product?.image ?? null, price: r.product?.price ?? null }} />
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
