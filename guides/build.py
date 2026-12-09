#!/usr/bin/env python3
"""
Génère les pages d'idées cadeaux (pages HTML statiques, lisibles sans compte et par Google)
à partir des fichiers JSON de ce dossier.

    python3 guides/build.py

Sorties (dans public/, copié tel quel par Vite) :
  - public/idees/<slug>/index.html  : une page par fichier JSON
  - public/idees/index.html         : la liste des pages
  - public/sitemap.xml              : les entrées /idees/ sont remplacées, les autres sont gardées

Données : les sélections partent des envies réellement ajoutées sur le site, sans jamais montrer
une personne, une liste ou un enfant. Un produit porte la mention « repéré dans plusieurs listes »
(champ "popular") seulement s'il a été ajouté par au moins deux comptes différents.

Photos : guides/data/images.json associe chaque lien produit à l'adresse de sa photo (chargée directement
depuis le site du magasin). SHOW_AMAZON_IMAGES = False masque d'un coup toutes les photos hébergées par Amazon
(le règlement du programme Partenaires n'autorise ses photos que via son API) : la fiche garde alors une vignette
de couleur. Pas de prix affiché.

Liens partenaires : mêmes identifiants que la table Supabase `affiliate_programs` (programmes actifs).
AMAZON_BE_TAG est vide tant que le nouvel identifiant Amazon Belgique n'est pas attribué : les liens
amazon.com.be partent alors sans identifiant. Le mettre à jour puis relancer le script.
Le bouton « Ajouter à ma liste » envoie le lien SANS identifiant : le site l'ajoute lui-même à l'affichage.
"""
import html
import json
import pathlib
import re
from urllib.parse import quote, urlencode, urlsplit, urlunsplit, parse_qsl

SITE = "https://iwantthis.gift"
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "idees"

AMAZON_BE_TAG = ""  # nouvel identifiant Amazon Belgique, à remplir dès qu'Amazon l'attribue
SHOW_AMAZON_IMAGES = False  # True : affiche aussi les photos hébergées par Amazon (m.media-amazon.com)

IMAGES = json.loads((pathlib.Path(__file__).parent / "data" / "images.json").read_text(encoding="utf-8"))

# Programmes actifs (cf. table affiliate_programs) : domaine → règle
AFFILIATES = {
    "amazon.fr": ("param", "tag", "iwantthis0e2-21"),
    "amazon.nl": ("param", "tag", "iwantthis05-21"),
    "bol.com": ("template", "https://partner.bol.com/click/click?p=2&t=url&s=1555972&f=TXL&url={url}&name=iwantthis"),
    "coolblue.be": ("template", "https://www.awin1.com/cread.php?awinmid=85165&awinaffid=3144286&ued={url}"),
    "dreamland.be": ("template", "https://www.awin1.com/cread.php?awinmid=16159&awinaffid=3144286&ued={url}"),
}
if AMAZON_BE_TAG:
    AFFILIATES["amazon.com.be"] = ("param", "tag", AMAZON_BE_TAG)

SHOP_NAMES = {
    "amazon.com.be": "Amazon.com.be", "amazon.fr": "Amazon.fr", "amazon.nl": "Amazon.nl",
    "bol.com": "bol", "coolblue.be": "Coolblue", "dreamland.be": "DreamLand", "fr.fnac.be": "Fnac",
    "mediamarkt.be": "MediaMarkt", "lego.com": "LEGO", "decathlon.be": "Decathlon",
    "zara.com": "Zara", "uniqlo.com": "Uniqlo", "bonsoirs.com": "Bonsoirs", "sezane.com": "Sézane",
    "kujten.com": "Kujten", "intimissimi.com": "Intimissimi", "eric-bompard.com": "Eric Bompard",
    "majoliebougie.com": "Ma Jolie Bougie",
}
PLACEHOLDER_COLORS = ["#ffe4dc", "#e3f0ff", "#e8f6e9", "#fff3cf", "#efe6ff", "#ffe6f0"]

UMAMI = '<script defer src="https://cloud.umami.is/script.js" data-website-id="a914a95b-e74b-434e-905b-614f507be211" data-domains="iwantthis.gift"></script>'
AMAZON_NOTE = "En tant que Partenaire Amazon, I Want This réalise un bénéfice sur les achats remplissant les conditions requises."

e = lambda s: html.escape(str(s), quote=True)

# Mur décalé : chaque fiche occupe autant de rangées de 4 px que sa hauteur (repli : grille simple sans script)
MASONRY_JS = ("(function(){var R=4,G=function(g){return parseFloat(getComputedStyle(g).columnGap)||14};"
    "function lay(){document.querySelectorAll('.pins').forEach(function(g){g.classList.add('masonry');var gap=G(g);"
    "g.querySelectorAll('.pin').forEach(function(p){p.style.gridRowEnd='span '+Math.ceil((p.getBoundingClientRect().height+gap)/R)})})}"
    "var t;function soon(){clearTimeout(t);t=setTimeout(lay,60)}"
    "document.querySelectorAll('.pins img').forEach(function(i){if(!i.complete){i.addEventListener('load',soon);i.addEventListener('error',soon)}});"
    "if(window.ResizeObserver){var ro=new ResizeObserver(soon);document.querySelectorAll('.pin').forEach(function(p){ro.observe(p)})}"
    "addEventListener('resize',soon);addEventListener('load',lay);lay()})();")


def host(url: str) -> str:
    h = urlsplit(url).hostname or ""
    return h[4:] if h.startswith("www.") else h


def shop(url: str) -> str:
    return SHOP_NAMES.get(host(url), host(url))


def affiliate(url: str) -> str:
    rule = AFFILIATES.get(host(url))
    if not rule:
        return url
    if rule[0] == "param":
        p = urlsplit(url)
        q = [kv for kv in parse_qsl(p.query) if kv[0] != rule[1]] + [(rule[1], rule[2])]
        return urlunsplit((p.scheme, p.netloc, p.path, urlencode(q), ""))
    return rule[1].replace("{url}", quote(url, safe=""))


def slugify(t: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")


def add_link(url: str, name: str) -> str:
    return f"{SITE}/#/?add=1&u={quote(url, safe='')}&t={quote(name, safe='')}"


def image(url: str):
    img = IMAGES.get(url) or IMAGES.get(url.rstrip("/")) or IMAGES.get(url.rstrip("/") + "/")
    if img and not SHOW_AMAZON_IMAGES and "media-amazon.com" in img:
        return None
    return img


def thumb(url: str, alt: str, cls: str = "") -> str:
    """Photo produit (chargée depuis le magasin) ; vignette de couleur si absente ou en erreur."""
    img = image(url)
    color = PLACEHOLDER_COLORS[sum(map(ord, url)) % len(PLACEHOLDER_COLORS)]
    if not img:
        return f'<span class="ph {cls}" style="background:{color}" aria-hidden="true">🎁</span>'
    return (f'<img class="{cls}" src="{e(img)}" alt="{e(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" '
            f'onerror="this.outerHTML=\'<span class=&quot;ph {cls}&quot; style=&quot;background:{color}&quot; aria-hidden=&quot;true&quot;>🎁</span>\'">')


def rich(s: str) -> str:
    """Texte échappé, avec **gras** et [lien](/chemin) autorisés."""
    s = e(re.sub(r"<strong>(.*?)</strong>", r"**\1**", s))
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    return re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", r'<a href="\2">\1</a>', s)


def page(title, description, canonical, body, jsonld=None, og_image=None):
    ld = "".join(f'<script type="application/ld+json">{json.dumps(x, ensure_ascii=False)}</script>' for x in (jsonld or []))
    return f"""<!doctype html>
<html lang="fr-BE">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(description)}">
<link rel="canonical" href="{e(canonical)}">
<meta name="theme-color" content="#fafaf9">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="I Want This">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(description)}">
<meta property="og:url" content="{e(canonical)}">
<meta property="og:image" content="{e(og_image or SITE + "/og.png")}">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/idees/guides.css">
{UMAMI}
{ld}
</head>
<body>
<header class="top"><div class="wrap">
  <a class="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28">I Want This</a>
  <nav><a href="/idees/">Idées cadeaux</a><a class="nav-cta" href="/">Créer ma liste</a></nav>
</div></header>
<div class="wrap">
<p class="disclosure">{AMAZON_NOTE} Certains liens de cette page sont des liens partenaires.</p>
{body}
<footer>
  <p><strong>Liens partenaires.</strong> Certains liens de cette page sont des liens partenaires : le prix ne change pas pour vous, mais I Want This peut toucher une petite commission si vous achetez. {AMAZON_NOTE}</p>
  <p>Les prix et la disponibilité changent souvent : seuls ceux affichés sur le site du magasin font foi.</p>
  <p><a href="/">I Want This</a> · <a href="/idees/">Idées cadeaux</a> · <a href="/exemple/">Exemple de liste</a> · <a href="/privacy.html">Confidentialité</a></p>
</footer>
</div>
<script>{MASONRY_JS}</script>
</body>
</html>
"""


def card(it):
    """Fiche façon Pinterest : grande photo, bouton « + » pour l'ajouter à sa liste, texte dessous."""
    name, url, store = it["name"], it["url"], shop(it["url"])
    pop = '<span class="badge" title="Ajouté par au moins deux comptes I Want This">Dans plusieurs listes</span>' if it.get("popular") else ""
    age = f'<span class="chip">{e(it["age"])}</span>' if it.get("age") else ""
    return f"""<article class="pin">
  <div class="pin-media">
    <a href="{e(affiliate(url))}" target="_blank" rel="sponsored nofollow noopener" tabindex="-1" aria-hidden="true">{thumb(url, name)}</a>
    {pop}
    <a class="save" href="{e(add_link(url, name))}" aria-label="Ajouter « {e(name)} » à ma liste">+ Ma liste</a>
  </div>
  <div class="pin-body">
    <h3><a href="{e(affiliate(url))}" target="_blank" rel="sponsored nofollow noopener">{e(name)}</a></h3>
    <p class="pin-shop">{age}<span>{e(store)}</span></p>
    <p class="pin-text">{rich(it['text'])}</p>
    <a class="pin-go" href="{e(affiliate(url))}" target="_blank" rel="sponsored nofollow noopener">Voir chez {e(store)} <span aria-hidden="true">→</span></a>
  </div>
</article>"""


def all_items(g):
    return [it for s in g["sections"] for it in s.get("items", [])]


def board(g, big=False):
    """Carte d'une sélection avec un collage de 3 photos (style tableau Pinterest)."""
    its = all_items(g)[:3]
    if its:
        imgs = "".join(f'<span class="cell b{i}">{thumb(it["url"], "")}</span>' for i, it in enumerate(its))
        collage = f'<div class="collage">{imgs}</div>'
    else:
        collage = '<div class="collage text-cover"><span>🎁</span><span>Le guide</span></div>'
    n = len(all_items(g))
    count = f'<span class="count">{n} idées</span>' if n else '<span class="count">À lire</span>'
    return f"""<a class="board{' big' if big else ''}" href="/idees/{e(g['slug'])}/">
  {collage}
  <span class="kicker">{e(g['kicker'])}</span>
  <strong>{e(g['title'])}</strong>
  <span class="board-sum">{e(g['summary'])}</span>
  {count}
</a>"""


def hero_art(items):
    """Mosaïque de 4 photos à droite du titre (ordinateur) ; masquée sur mobile."""
    pics = [it for it in items if image(it["url"])][:4]
    if len(pics) < 3:
        return ""
    return '<div class="hero-art" aria-hidden="true">' + "".join(
        f'<span class="art a{i}">{thumb(it["url"], "")}</span>' for i, it in enumerate(pics)) + "</div>"


def tips_block(g):
    cards = []
    for t in g["tips"]:
        m = re.match(r"\*\*(.+?)\*\*\s*(.*)", t)
        head, rest = (m.group(1), m.group(2)) if m else ("", t)
        cards.append(f'<li>{f"<strong>{e(head)}</strong>" if head else ""}<span>{rich(rest)}</span></li>')
    return f'<aside class="tips"><h2>{e(g["tips_title"])}</h2><ol>{"".join(cards)}</ol></aside>'


FINDER = """<aside class="finder-cta">
  <div><span class="kicker">Nouveau</span>
  <h2>Des idées sur mesure en 30 secondes</h2>
  <p>Dites-nous pour qui (vous, un enfant ou un proche), son âge et ce qu'il ou elle aime : nous proposons des idées à ajouter à une liste ou à offrir.</p></div>
  <a class="btn btn-accent" href="/#/idees?trouver=1">Trouver des idées</a>
</aside>"""


def build_guide(g, guides):
    canonical = f"{SITE}/idees/{g['slug']}/"
    n_items = sum(len(s.get("items", [])) for s in g["sections"])
    meta = f"Mis à jour le {e(g['updated_label'])}" + (f" · {n_items} idées" if n_items else "")
    parts = [f"""<p class="crumbs"><a href="/">Accueil</a> › <a href="/idees/">Idées cadeaux</a> › {e(g['title'])}</p>
<section class="hero hero-split">
  <div class="hero-text">
  <span class="kicker">{e(g['kicker'])}</span>
  <h1>{e(g['title'])}</h1>
  {''.join(f'<p class="lede">{rich(p)}</p>' if i == 0 else f'<p>{rich(p)}</p>' for i, p in enumerate(g['intro']))}
  <p class="meta">{meta}</p>
  </div>
  {hero_art(all_items(g))}
</section>"""]
    item_sections = [s for s in g["sections"] if s.get("items")]
    if len(item_sections) > 1:
        parts.append('<nav class="chips" aria-label="Rubriques">' + "".join(
            f'<a href="#{slugify(s["title"])}">{e(s["title"])}</a>' for s in item_sections) + "</nav>")
    if g.get("tips"):
        parts.append(tips_block(g))
    items_ld = []
    for s in g["sections"]:
        body = "".join(f"<p>{rich(p)}</p>" for p in s.get("paragraphs", []))
        if s.get("list"):
            body += "<ul>" + "".join(f"<li>{rich(x)}</li>" for x in s["list"]) + "</ul>"
        if s.get("items"):
            for it in s["items"]:
                items_ld.append({"@type": "ListItem", "position": len(items_ld) + 1, "name": it["name"], "url": it["url"]})
            body += f'<div class="pins">{"".join(card(it) for it in s["items"])}</div>'
        sub = f'<p class="sub">{rich(s["sub"])}</p>' if s.get("sub") else ""
        cls = ' class="text"' if not s.get("items") else ""
        parts.append(f'<section id="{slugify(s["title"])}"{cls}>\n  <h2>{e(s["title"])}</h2>\n  {sub}\n  {body}\n</section>')
    if item_sections:
        parts.append(FINDER)
    parts.append(f"""<section class="cta">
  <h2>{e(g.get('cta_title', 'Une liste d’envies à partager ?'))}</h2>
  <p>{e(g.get('cta_text', 'Créez votre liste, partagez-la avec vos proches : chacun indique ce qu’il offre, sans doublon et sans gâcher la surprise.'))}</p>
  <a class="btn btn-accent" href="/">Créer ma liste gratuitement</a>
</section>""")
    if g.get("faq"):
        parts.append('<section class="text"><h2>Questions fréquentes</h2>' + "".join(
            f"<details><summary>{e(f['q'])}</summary><p>{rich(f['a'])}</p></details>" for f in g["faq"]) + "</section>")
    others = [o for o in guides if o["slug"] != g["slug"]]
    parts.append('<section><h2>D’autres idées</h2><div class="boards">' + "".join(board(o) for o in others[:4]) + "</div></section>")
    jsonld = [{"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Accueil", "item": f"{SITE}/"},
        {"@type": "ListItem", "position": 2, "name": "Idées cadeaux", "item": f"{SITE}/idees/"},
        {"@type": "ListItem", "position": 3, "name": g["title"], "item": canonical}]}]
    if items_ld:
        jsonld.append({"@context": "https://schema.org", "@type": "ItemList", "name": g["title"], "itemListElement": items_ld})
    else:
        jsonld.append({"@context": "https://schema.org", "@type": "Article", "headline": g["title"], "dateModified": g["updated"],
                       "author": {"@type": "Person", "name": "Gregory Goemaere"}, "publisher": {"@type": "Organization", "name": "I Want This"}})
    if g.get("faq"):
        jsonld.append({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": f["q"], "acceptedAnswer": {"@type": "Answer", "text": re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", f["a"])}} for f in g["faq"]]})
    out = OUT / g["slug"] / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    first = next((image(it["url"]) for it in all_items(g) if image(it["url"])), None)
    out.write_text(page(g["seo_title"], g["description"], canonical, "\n".join(parts), jsonld, first), encoding="utf-8")
    return out


def build_index(guides):
    boards = "".join(board(g, big=(i == 0)) for i, g in enumerate(guides))
    seen, popular = set(), []
    for g in guides:
        for it in all_items(g):
            if it.get("popular") and it["url"] not in seen:
                seen.add(it["url"]); popular.append(it)
    body = f"""<section class="hero hero-split hero-index">
  <div class="hero-text">
  <span class="kicker">Idées cadeaux</span>
  <h1>Les idées cadeaux de la communauté I Want This</h1>
  <p class="lede">Chaque jour, les membres d'I Want This ajoutent à leur liste d'envies ce qui leur ferait vraiment plaisir. Nous partons de ces envies, sans jamais montrer qui les a ajoutées, pour proposer des sélections par âge, par personne et par budget.</p>
  <p>Chaque idée se garde en un clic dans votre propre liste, à partager ensuite avec vos proches.</p>
  </div>
  {hero_art(popular)}
</section>
{FINDER}
<div class="boards">{boards}</div>
<section>
  <h2>Repérées dans plusieurs listes</h2>
  <p class="sub">Les envies ajoutées par au moins deux comptes différents, toutes sélections confondues.</p>
  <div class="pins">{"".join(card(it) for it in popular)}</div>
</section>
<section class="cta">
  <h2>Une liste d’envies à partager ?</h2>
  <p>Créez votre liste, partagez-la avec vos proches : chacun indique ce qu’il offre, sans doublon et sans gâcher la surprise.</p>
  <a class="btn btn-accent" href="/">Créer ma liste gratuitement</a>
</section>"""
    first = next((image(it["url"]) for it in popular if image(it["url"])), None)
    (OUT / "index.html").write_text(page("Idées cadeaux par âge, par personne et par budget · I Want This",
        "Idées cadeaux tirées des vraies listes d'envies des membres d'I Want This : enfants, ados, elle, lui, maison, Secret Santa. Disponibles en Belgique.",
        f"{SITE}/idees/", body, og_image=first), encoding="utf-8")


def build_data(guides):
    """Données des sélections pour l'onglet « Idées » de l'application (même contenu, même look)."""
    out = []
    for g in guides:
        secs = []
        for s_ in g["sections"]:
            its = [{"name": it["name"], "text": re.sub(r"\*\*(.+?)\*\*", r"\1", it["text"]), "url": it["url"],
                    "shop": shop(it["url"]), "image": image(it["url"]), "popular": bool(it.get("popular")),
                    "age": it.get("age")} for it in s_.get("items", [])]
            if its:
                secs.append({"title": s_["title"], "sub": re.sub(r"\*\*(.+?)\*\*", r"\1", s_.get("sub", "")), "items": its})
        out.append({"slug": g["slug"], "kicker": g["kicker"], "title": g["title"], "summary": g["summary"],
                    "intro": re.sub(r"\*\*(.+?)\*\*|\[([^\]]+)\]\([^)]+\)", lambda m: m.group(1) or m.group(2), g["intro"][0]),
                    "sections": secs})
    (OUT / "data.json").write_text(json.dumps({"guides": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build_sitemap(guides):
    path = ROOT / "public" / "sitemap.xml"
    old = path.read_text(encoding="utf-8") if path.exists() else ""
    keep = [m for m in re.findall(r"<url>.*?</url>", old, re.S) if "/idees/" not in m]
    last = max(g["updated"] for g in guides)
    new = [f"  <url><loc>{SITE}/idees/</loc><lastmod>{last}</lastmod></url>"] + [
        f"  <url><loc>{SITE}/idees/{g['slug']}/</loc><lastmod>{g['updated']}</lastmod></url>" for g in guides]
    urls = [f"  {u.strip()}" for u in keep[:2]] + new + [f"  {u.strip()}" for u in keep[2:]]
    path.write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(urls) + "\n</urlset>\n", encoding="utf-8")


if __name__ == "__main__":
    guides = sorted((json.loads(p.read_text(encoding="utf-8")) for p in pathlib.Path(__file__).parent.glob("*.json")), key=lambda g: g.get("order", 99))  # guides/data/ est ignoré
    for g in guides:
        print("page :", build_guide(g, guides).relative_to(ROOT))
    build_index(guides)
    build_data(guides)
    build_sitemap(guides)
    print("index et sitemap.xml générés")
