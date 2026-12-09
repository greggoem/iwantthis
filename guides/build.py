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

Amazon : pas d'image ni de prix recopiés des pages Amazon (règlement du programme Partenaires).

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
    "zara.com": "Zara", "uniqlo.com": "Uniqlo", "bonsoirs.com": "Bonsoirs",
}

UMAMI = '<script defer src="https://cloud.umami.is/script.js" data-website-id="a914a95b-e74b-434e-905b-614f507be211" data-domains="iwantthis.gift"></script>'
AMAZON_NOTE = "En tant que Partenaire Amazon, I Want This réalise un bénéfice sur les achats remplissant les conditions requises."

e = lambda s: html.escape(str(s), quote=True)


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


def add_link(url: str, name: str) -> str:
    return f"{SITE}/#/?add=1&u={quote(url, safe='')}&t={quote(name, safe='')}"


def rich(s: str) -> str:
    """Texte échappé, avec **gras** et [lien](/chemin) autorisés."""
    s = e(re.sub(r"<strong>(.*?)</strong>", r"**\1**", s))
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    return re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", r'<a href="\2">\1</a>', s)


def page(title, description, canonical, body, jsonld=None):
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
<meta property="og:image" content="{SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/idees/guides.css">
{UMAMI}
{ld}
</head>
<body>
<div class="wrap">
<header class="top">
  <a class="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28">I Want This</a>
  <nav><a href="/idees/">Idées cadeaux</a><a href="/">Créer ma liste</a></nav>
</header>
<p class="disclosure">{AMAZON_NOTE} Certains liens de cette page sont des liens partenaires.</p>
{body}
<footer>
  <p><strong>Liens partenaires.</strong> Certains liens de cette page sont des liens partenaires : le prix ne change pas pour vous, mais I Want This peut toucher une petite commission si vous achetez. {AMAZON_NOTE}</p>
  <p>Les prix et la disponibilité changent souvent : seuls ceux affichés sur le site du magasin font foi.</p>
  <p><a href="/">I Want This</a> · <a href="/idees/">Idées cadeaux</a> · <a href="/exemple/">Exemple de liste</a> · <a href="/privacy.html">Confidentialité</a></p>
</footer>
</div>
</body>
</html>
"""


def card(it):
    tags = []
    if it.get("age"):
        tags.append(f"<li>{e(it['age'])}</li>")
    if it.get("popular"):
        tags.append('<li class="pop" title="Ajouté par plusieurs comptes I Want This">Repéré dans plusieurs listes</li>')
    tags.append(f"<li>{e(shop(it['url']))}</li>")
    return f"""<article class="card">
  <h3>{e(it['name'])}</h3>
  <ul class="tags">{''.join(tags)}</ul>
  <p>{rich(it['text'])}</p>
  <div class="actions">
    <a class="btn btn-primary" href="{e(affiliate(it['url']))}" target="_blank" rel="sponsored nofollow noopener">Voir chez {e(shop(it['url']))}</a>
    <a class="btn" href="{e(add_link(it['url'], it['name']))}">+ Ajouter à ma liste</a>
  </div>
</article>"""


def build_guide(g, guides):
    canonical = f"{SITE}/idees/{g['slug']}/"
    n_items = sum(len(s.get("items", [])) for s in g["sections"])
    meta = f"Mis à jour le {e(g['updated_label'])}" + (f" · {n_items} idées" if n_items else "")
    parts = [f"""<p class="crumbs"><a href="/">Accueil</a> › <a href="/idees/">Idées cadeaux</a> › {e(g['title'])}</p>
<section class="hero">
  <span class="kicker">{e(g['kicker'])}</span>
  <h1>{e(g['title'])}</h1>
  {''.join(f'<p class="lede">{rich(p)}</p>' if i == 0 else f'<p>{rich(p)}</p>' for i, p in enumerate(g['intro']))}
  <p class="meta">{meta}</p>
</section>"""]
    if g.get("tips"):
        parts.append(f"""<aside class="box note">
  <h2>{e(g['tips_title'])}</h2>
  <ul>{''.join(f'<li>{rich(t)}</li>' for t in g['tips'])}</ul>
</aside>""")
    items_ld = []
    for s in g["sections"]:
        body = "".join(f"<p>{rich(p)}</p>" for p in s.get("paragraphs", []))
        if s.get("list"):
            body += "<ul>" + "".join(f"<li>{rich(x)}</li>" for x in s["list"]) + "</ul>"
        if s.get("items"):
            for it in s["items"]:
                items_ld.append({"@type": "ListItem", "position": len(items_ld) + 1, "name": it["name"], "url": it["url"]})
            body += f'<div class="cards">{"".join(card(it) for it in s["items"])}</div>'
        sub = f'<p class="sub">{rich(s["sub"])}</p>' if s.get("sub") else ""
        parts.append(f"<section>\n  <h2>{e(s['title'])}</h2>\n  {sub}\n  {body}\n</section>")
    parts.append(f"""<section class="cta">
  <h2>{e(g.get('cta_title', 'Une liste d’envies à partager ?'))}</h2>
  <p>{e(g.get('cta_text', 'Créez votre liste, partagez-la avec vos proches : chacun indique ce qu’il offre, sans doublon et sans gâcher la surprise.'))}</p>
  <a class="btn btn-accent" href="/">Créer ma liste gratuitement</a>
</section>""")
    if g.get("faq"):
        parts.append("<section><h2>Questions fréquentes</h2>" + "".join(
            f"<details><summary>{e(f['q'])}</summary><p>{rich(f['a'])}</p></details>" for f in g["faq"]) + "</section>")
    others = [o for o in guides if o["slug"] != g["slug"]]
    parts.append('<section><h2>D’autres idées</h2><div class="guides">' + "".join(
        f'<a class="guide" href="/idees/{e(o["slug"])}/"><span class="kicker">{e(o["kicker"])}</span><strong>{e(o["title"])}</strong><span>{e(o["summary"])}</span></a>'
        for o in others[:4]) + "</div></section>")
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
    out.write_text(page(g["seo_title"], g["description"], canonical, "\n".join(parts), jsonld), encoding="utf-8")
    return out


def build_index(guides):
    cards = "".join(f"""<a class="guide" href="/idees/{e(g['slug'])}/"><span class="kicker">{e(g['kicker'])}</span><strong>{e(g['title'])}</strong><span>{e(g['summary'])}</span></a>""" for g in guides)
    body = f"""<section class="hero">
  <span class="kicker">Idées cadeaux</span>
  <h1>Les idées cadeaux de la communauté I Want This</h1>
  <p class="lede">Chaque jour, les membres d'I Want This ajoutent à leur liste d'envies ce qui leur ferait vraiment plaisir. Nous partons de ces envies, sans jamais montrer qui les a ajoutées, pour proposer des sélections par âge, par personne et par budget.</p>
  <p>Chaque idée se garde en un clic dans votre propre liste, à partager ensuite avec vos proches.</p>
</section>
<div class="guides">{cards}</div>
<section class="cta">
  <h2>Une liste d’envies à partager ?</h2>
  <p>Créez votre liste, partagez-la avec vos proches : chacun indique ce qu’il offre, sans doublon et sans gâcher la surprise.</p>
  <a class="btn btn-accent" href="/">Créer ma liste gratuitement</a>
</section>"""
    (OUT / "index.html").write_text(page("Idées cadeaux par âge, par personne et par budget · I Want This",
        "Idées cadeaux tirées des vraies listes d'envies des membres d'I Want This : enfants, ados, elle, lui, maison, Secret Santa. Disponibles en Belgique.",
        f"{SITE}/idees/", body), encoding="utf-8")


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
    guides = sorted((json.loads(p.read_text(encoding="utf-8")) for p in pathlib.Path(__file__).parent.glob("*.json")), key=lambda g: g.get("order", 99))
    for g in guides:
        print("page :", build_guide(g, guides).relative_to(ROOT))
    build_index(guides)
    build_sitemap(guides)
    print("index et sitemap.xml générés")
