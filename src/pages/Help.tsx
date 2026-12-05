import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Icon, { type IconName } from '../components/Icon'
import MARKS from '../help-marks.json'

/** Un repère numéroté posé sur une capture (x, y en % de l'image) */
interface Mark { n: number; x: number; y: number }
interface Shot { src: string; alt: string }
interface Step { title: string; text: ReactNode; shots?: Shot[] }
interface Section { id: string; icon: IconName; title: string; intro: ReactNode; steps: Step[]; soon?: boolean }

const N = ({ n }: { n: number }) => <span className="help-n" aria-label={`repère ${n}`}>{n}</span>

const SECTIONS: Section[] = [
  {
    id: 'liste', icon: 'gift', title: 'Créer sa liste',
    intro: <>Votre liste d'envies se remplit en collant simplement le lien d'un produit : le nom, l'image et le prix sont récupérés pour vous.</>,
    steps: [
      {
        title: 'Collez le lien du produit',
        text: <>Touchez <strong>Ajouter</strong>, puis collez le lien <N n={1} /> copié depuis le site du magasin. Sur téléphone, <strong>Coller le lien</strong> <N n={2} /> le fait pour vous. Touchez <strong>Continuer</strong> <N n={3} />.</>,
        shots: [{ src: 'liste-1-lien', alt: 'Fenêtre « Ajouter une envie » avec le champ du lien' }],
      },
      {
        title: 'Vérifiez et complétez',
        text: <>L'image <N n={1} />, le nom et le prix arrivent tout seuls. Si le site propose plusieurs photos, elles s'affichent en vignettes : touchez celle que vous préférez (ou plus tard, <strong>Modifier › Voir les photos du site</strong>). Précisez la taille ou la couleur dans <strong>Détails</strong> <N n={2} />, puis <strong>Ajouter à ma liste</strong> <N n={3} />. Pas de lien ? Remplissez simplement les champs à la main.</>,
        shots: [{ src: 'liste-2-formulaire', alt: 'Formulaire prérempli avec image, nom et prix' }],
      },
      {
        title: 'Votre liste est prête',
        text: <>Vos envies s'affichent avec leur image et leur prix. <strong>Partager</strong> <N n={1} /> envoie votre liste à vos proches, <strong>Ajouter</strong> <N n={2} /> en ajoute une autre, et le menu <strong>⋯</strong> <N n={3} /> de chaque envie permet de la modifier, de la mettre en favori ou de la supprimer.</>,
        shots: [{ src: 'liste-3-liste', alt: 'La liste avec trois envies' }],
      },
    ],
  },
  {
    id: 'site', icon: 'external', title: 'Ajouter depuis un site',
    intro: <>Sur ordinateur, pas besoin de copier le lien : un clic depuis la page du produit suffit.</>,
    steps: [
      {
        title: 'Installez l\'extension',
        text: <>Dans <strong>Réglages › Extension</strong>, touchez <strong>Installer</strong> <N n={1} /> pour votre navigateur (Chrome, Edge, Brave, Opera ou Firefox). Une petite icône I Want This apparaît dans la barre du navigateur.</>,
        shots: [{ src: 'site-1-extension', alt: 'Page Extension avec les boutons Installer' }],
      },
      {
        title: 'Un clic sur la page du produit',
        text: <>Sur la fiche d'un produit, cliquez sur l'icône : l'envie s'ouvre déjà remplie, avec l'image et le prix, même sur les magasins qui bloquent la lecture automatique. Pas d'extension possible ? Glissez le bouton <strong>Ajouter à I Want This</strong> <N n={1} /> dans votre barre de favoris : il fait la même chose.</>,
        shots: [{ src: 'site-2-bouton', alt: 'Le bouton à glisser dans la barre de favoris' }],
      },
    ],
  },
  {
    id: 'appli', icon: 'share', title: 'Ajouter depuis une appli',
    intro: <>Vous trouvez une envie dans l'appli d'une marque (Zara, H&amp;M, Amazon…) ? Utilisez son bouton <strong>Partager</strong>.</>,
    steps: [
      {
        title: 'Android et iPhone',
        text: <>Sur <strong>Android</strong>, installez d'abord I Want This sur l'écran d'accueil : il apparaît alors dans le menu <strong>Partager</strong> des applis. Sur <strong>iPhone</strong>, choisissez <strong>Copier le lien</strong>, puis collez-le dans I Want This. Le détail est dans <strong>Réglages › Extension</strong> <N n={1} />.</>,
        shots: [{ src: 'appli-1-guide', alt: 'Explications pour Android et iPhone' }],
      },
      {
        title: 'Le formulaire arrive déjà rempli',
        text: <>I Want This lit la fiche du produit : l'image <N n={1} />, le nom et le prix sont prêts. Vérifiez, complétez la taille ou la couleur, et enregistrez.</>,
        shots: [{ src: 'appli-2-partage', alt: 'Formulaire rempli après un partage' }],
      },
    ],
  },
  {
    id: 'organiser', icon: 'star', title: 'Organiser sa liste',
    intro: <>Rassemblez plusieurs liens sous une même envie, mettez en avant vos préférées et choisissez votre affichage.</>,
    steps: [
      {
        title: 'Créez un groupe',
        text: <>Dans le menu <strong>⋯</strong>, choisissez <strong>Nouveau groupe d'envies</strong> <N n={1} /> : une collection de livres, plusieurs modèles au choix… Si un seul cadeau suffit, cochez <strong>Un seul à choisir</strong> : dès qu'un proche en achète un, les autres ne sont plus proposés.</>,
        shots: [{ src: 'orga-1-groupe', alt: 'Menu ⋯ avec « Nouveau groupe d’envies »' }],
      },
      {
        title: 'Favoris, tri et affichage',
        text: <>Le groupe <N n={1} /> se déplie pour montrer ses éléments. Le menu <strong>⋯</strong> de chaque envie permet de la marquer comme <strong>favori</strong> (étoile) : vos favoris passent en tête. Par défaut, les envies <strong>les plus récentes</strong> s'affichent en premier ; touchez la flèche à côté du tri (sur ordinateur, <strong>Les plus récentes d'abord</strong>) pour inverser l'ordre. Triez aussi par nom, prix, magasin ou statut, et passez de la vue liste à la galerie avec les boutons <N n={2} />.</>,
        shots: [{ src: 'orga-2-liste', alt: 'Liste avec un groupe et un favori' }],
      },
    ],
  },
  {
    id: 'partager', icon: 'share', title: 'Partager sa liste',
    intro: <>Envoyez votre liste à qui vous voulez : un lien suffit.</>,
    steps: [
      {
        title: 'Envoyez le lien',
        text: <>Touchez <strong>Partager</strong> : copiez le lien <N n={1} /> ou envoyez-le directement par WhatsApp ou par e-mail, avec un message et une image prêts. Vos proches se connectent et voient votre liste ; elle apparaît ensuite dans leurs <strong>Listes de mes proches</strong>.</>,
        shots: [{ src: 'partager-1', alt: 'Fenêtre « Partager ma liste »' }],
      },
    ],
  },
  {
    id: 'offrir', icon: 'bag', title: 'Offrir un cadeau',
    intro: <>Retrouvez les listes de vos proches, et indiquez ce que vous achetez pour éviter les doublons.</>,
    steps: [
      {
        title: 'Les listes de vos proches',
        text: <>Dans <strong>Listes de mes proches</strong>, chaque personne <N n={1} /> a sa carte, avec ses événements. Les listes y arrivent toutes seules quand on vous partage un lien ou que vous rejoignez un événement.</>,
        shots: [{ src: 'offrir-1-proches', alt: 'Listes de mes proches' }],
      },
      {
        title: 'Touchez « Je l\'offre »',
        text: <>Sur la liste d'un proche, touchez <strong>Je l'offre</strong> à côté d'une envie. Dites si vous <strong>allez l'acheter</strong> ou si c'est <strong>déjà acheté</strong> <N n={1} /> (sans prix sur l'envie, vous pouvez noter ce que vous avez payé, pour votre budget), choisissez l'occasion puis <strong>Confirmer</strong> <N n={2} />. L'envie est réservée tout de suite : les autres invités le voient, la personne ne le découvre qu'après la date de remise.</>,
        shots: [{ src: 'offrir-2-liste', alt: 'Je vais l\'acheter ou déjà acheté, puis l\'occasion' }],
      },
      {
        title: 'Vos cadeaux à offrir',
        text: <>La page <strong>À offrir</strong> fait le point <N n={1} /> : <strong>à choisir</strong> (les personnes tirées au sort pour vous ou vos enfants, les cadeaux communs qui attendent votre réponse), <strong>à acheter</strong> et <strong>acheté</strong>. Votre budget <N n={2} /> additionne ce qui est déjà dépensé et ce qui est encore prévu ; les envies sans prix sont signalées à part. Filtrez par événement et affichez tout <strong>par étape</strong> ou <strong>par personne</strong> <N n={3} />. Touchez <strong>C'est acheté</strong> une fois l'achat fait ; le crayon change la date de remise et, une fois l'achat fait, le prix payé ; vous pouvez aussi annuler. Un rappel (notification et e-mail) arrive 7 jours puis 2 jours avant la remise s'il reste quelque chose à faire.</>,
        shots: [{ src: 'offrir-3-a-offrir', alt: 'Page « Mes cadeaux à offrir » : à choisir, à acheter, acheté, budget' }],
      },
    ],
  },
  {
    id: 'commun', icon: 'users', title: 'Le cadeau commun',
    intro: <>Plusieurs à offrir un même cadeau ? Chacun dit s'il participe et combien, et vous suivez qui a payé. Le site ne fait pas circuler d'argent.</>,
    steps: [
      {
        title: 'Lancez un cadeau commun',
        text: <>Dans <strong>À offrir</strong>, touchez <strong>Nouveau cadeau commun</strong>. Pour qui : <strong>Un proche</strong> (cherchez-le parmi vos proches et leurs enfants) ou <strong>Quelqu'un d'autre</strong> <N n={1} /> qui n'est pas sur le site. Pour un proche ou un enfant (le vôtre compris), choisissez une envie <strong>Dans sa liste</strong> (elle est alors réservée) ou <strong>Autre chose</strong> : un lien ou juste une idée et un objectif. Ensuite <strong>Même part pour tous</strong> <N n={2} /> — le prix divisé, ou un montant précis demandé à chacun — ou <strong>Chacun ce qu'il veut</strong>. Depuis la liste d'un proche, le bouton <Icon name="users" size={14} /> à côté de « Je l'offre » lance directement un cadeau commun pour cette envie.</>,
        shots: [{ src: 'commun-1-nouveau', alt: 'Formulaire « Nouveau cadeau commun »' }],
      },
      {
        title: 'Invitez et suivez les réponses',
        text: <>Invitez vos proches, leurs enfants (c'est le parent qui tient la liste qui reçoit l'invitation), des adresses e-mail, ou partagez le lien <N n={1} /> : chacun répond <strong>Je participe</strong> ou <strong>Je ne participe pas</strong>. Vous voyez qui a répondu, relancez les autres et cochez qui a payé <N n={2} />. Vous pouvez nommer des co-organisateurs. La personne qui reçoit le cadeau, si elle est sur le site, ne voit jamais rien.</>,
        shots: [{ src: 'commun-2-suivi', alt: 'Suivi des réponses d\'un cadeau commun' }],
      },
      {
        title: 'Fermez la cagnotte',
        text: <>Touchez <strong>Fermer la cagnotte</strong> : chacun reçoit sa part finale. Si vous avez réuni plus que le prix <N n={1} />, réduisez les parts, ajoutez un petit cadeau ou un bon d'achat. Une fois le cadeau acheté, touchez <strong>Le cadeau est acheté</strong> : il rejoint ensuite vos cadeaux offerts.</>,
        shots: [{ src: 'commun-3-fermer', alt: 'Fermer la cagnotte avec un surplus' }],
      },
    ],
  },
  {
    id: 'surprise', icon: 'lock', title: 'La surprise',
    intro: <>Vous ne voyez jamais ce qu'on vous offre avant le jour J : c'est protégé par le serveur, pas seulement caché à l'écran.</>,
    steps: [
      {
        title: 'Tout reste « Surprise »',
        text: <>Sur votre liste, chaque envie affiche <strong>Surprise</strong> <N n={1} />, qu'elle soit achetée ou non. Continuez à ajouter ou modifier vos envies sans rien deviner.</>,
        shots: [{ src: 'surprise-1', alt: 'Envies marquées « Surprise »' }],
      },
      {
        title: 'Après la remise, les archives',
        text: <>Vous avez reçu vos cadeaux : pas de message ni d'e-mail pour vous les annoncer. Le lendemain de la date de remise, ils quittent simplement votre liste et sont rangés en bas de page, dans <strong>Cadeaux reçus · archives</strong> <N n={1} />, avec qui vous les a offerts. Pratique pour ne pas redemander la même chose.</>,
        shots: [{ src: 'surprise-2', alt: 'Archives des cadeaux reçus' }],
      },
    ],
  },
  {
    id: 'evenements', icon: 'calendar', title: 'Les événements',
    intro: <>Noël, anniversaire, crémaillère… Un événement réunit des proches : chacun voit les listes des autres.</>,
    steps: [
      {
        title: 'Créez un événement',
        text: <>Dans <strong>Événements</strong>, touchez <strong>Créer un événement</strong> <N n={1} /> : un nom et une date suffisent. Ajoutez si vous voulez une heure, un lieu et une image. Un événement rien que pour vos enfants (un Secret Santa entre cousins, par exemple) ? Cochez <strong>Je participe seulement pour mes enfants</strong> : votre liste n'y est pas montrée et vous n'êtes pas dans les tirages, mais vous organisez et suivez vos enfants. Le réglage se change aussi sur la page de l'événement, dans le menu <strong>Plus</strong>.</>,
        shots: [{ src: 'event-1-liste', alt: 'Page Événements' }],
      },
      {
        title: 'Invitez vos proches',
        text: <>Sur la page de l'événement, touchez <strong>Inviter</strong> <N n={1} />.</>,
        shots: [{ src: 'event-2-detail', alt: 'Page d\'un événement' }],
      },
      {
        title: 'Vos proches, quelqu\'un d\'autre, ou un lien',
        text: <>Touchez <strong>Choisir parmi mes proches</strong> et cochez ceux déjà sur le site <N n={1} /> : leurs enfants viennent avec eux. Pour quelqu'un d'autre, entrez son nom et son e-mail <N n={2} /> : il reçoit une invitation. Ou envoyez simplement le lien de l'événement (WhatsApp, e-mail…) <N n={3} />.</>,
        shots: [{ src: 'event-3-inviter', alt: 'Fenêtre « Ajouter des participants »' }],
      },
      {
        title: 'Vos invités acceptent',
        text: <>En ouvrant le lien, vos proches voient l'événement et touchent <strong>Rejoindre l'événement</strong> <N n={1} />. Rien n'est partagé avant leur accord.</>,
        shots: [{ src: 'event-4-rejoindre', alt: 'Page « Rejoindre l\'événement »' }],
      },
    ],
  },
  {
    id: 'tirage', icon: 'dice', title: 'Le tirage au sort',
    intro: <>Chacun offre un cadeau à une seule personne, tirée au sort : idéal pour les grandes familles. Un événement peut avoir plusieurs tirages, par exemple « Les parents » et « Les enfants ».</>,
    steps: [
      {
        title: 'Créez un ou plusieurs tirages',
        text: <>L'organisateur touche <strong>Créer un tirage</strong> (ou <strong>Ajouter un tirage</strong> s'il en existe déjà un), lui donne un nom et touche les personnes qui participent : des invités et aussi des listes d'enfants. Une même personne peut être dans plusieurs tirages. Pour éviter qu'un couple ou un frère et une sœur tombent l'un sur l'autre, touchez <strong>Ajouter une exception</strong> puis les deux personnes ; la flèche ⇄ passe à → pour une exception dans un seul sens. Il reste à toucher <strong>Lancer le tirage</strong> <N n={1} />. Le tirage forme une seule grande boucle : chacun offre à quelqu'un et reçoit de quelqu'un d'autre, sans petits groupes ni échanges à deux. Ensuite, <strong>Modifier</strong> change les participants et <strong>Refaire</strong> relance le tirage, après confirmation, en prévenant chacun.</>,
        shots: [{ src: 'tirage-1', alt: 'Tirage prêt, avec le bouton « Lancer le tirage »' }],
      },
      {
        title: 'Exclure un groupe d\'un coup',
        text: <>Des frères et sœurs ne doivent pas se tirer entre eux ? Dans le tirage, touchez <strong>Ajouter un groupe</strong>, touchez chacun d'eux <N n={1} /> puis <strong>Exclure entre eux</strong> <N n={2} />. Le groupe s'affiche sur une seule ligne (« Pas entre eux : … ») et la croix le retire. Un groupe doit compter au plus la moitié des participants, sinon le tirage est impossible.</>,
        shots: [{ src: 'tirage-groupe', alt: 'Ajouter un groupe : choix des personnes puis « Exclure entre eux »' }],
      },
      {
        title: 'Avec des personnes pas encore inscrites',
        text: <>Pas besoin d'attendre que tout le monde soit inscrit. Créez l'événement, puis touchez <strong>Inviter</strong> : avec <strong>Choisir parmi mes proches</strong>, cochez ceux déjà inscrits <N n={1} /> (leurs enfants viennent avec eux), et pour les autres entrez un nom et un e-mail <N n={2} /> (pour un enfant, cochez « enfant » et mettez l'e-mail d'un parent <N n={3} />). Faites ensuite le tirage tout de suite : les personnes pas encore inscrites y figurent déjà (avec une petite enveloppe). Chacune reçoit par e-mail le nom qu'elle a tiré, avec un lien pour s'inscrire (avec l'adresse de son choix) et voir la liste de cette personne. Une relance part 3 jours plus tard, puis 7 jours avant l'événement. Dans « En attente », vous pouvez renvoyer l'e-mail, corriger une adresse, ou relier la personne si elle s'est inscrite autrement (bouton <Icon name="users" size={14} />).</>,
        shots: [{ src: 'tirage-invites', alt: 'Inviter des personnes pas encore inscrites avant le tirage' }],
      },
      {
        title: 'Chacun découvre son résultat',
        text: <>Chaque participant touche <strong>Ouvrir</strong> <N n={1} /> sur la carte « À qui allez-vous offrir ? » et accède à la liste de la personne tirée. Pour une liste d'enfant, c'est le parent qui voit le résultat. Le résultat est secret : même l'organisateur ne voit que le sien.</>,
        shots: [{ src: 'tirage-2', alt: 'Carte « À qui allez-vous offrir ? » avec le bouton Ouvrir' }],
      },
    ],
  },
  {
    id: 'enfant', icon: 'users', title: 'Ajouter un enfant',
    intro: <>Votre enfant n'a pas d'e-mail ? Tenez sa liste depuis votre compte. Vos proches la voient comme les autres, et vous pouvez la remplir avec lui sans rien dévoiler de ce qui a été acheté.</>,
    steps: [
      {
        title: 'Ouvrez le menu de votre liste',
        text: <>Dans <strong>Ma liste</strong>, touchez <strong>⋯</strong> <N n={1} />, puis <strong>Ajouter un enfant ou un proche sans compte</strong> <N n={2} />.</>,
        shots: [{ src: 'enfant-1-menu', alt: 'Menu ⋯ ouvert avec « Ajouter un enfant ou un proche sans compte »' }],
      },
      {
        title: 'Son prénom, son âge, sa couleur',
        text: <>Indiquez son prénom <N n={1} /> (l'âge est facultatif) et choisissez la couleur de sa pastille <N n={2} />. Cochez les événements à venir auxquels il participe <N n={3} /> : les invités de ces événements verront sa liste. Puis <strong>Créer la liste</strong> <N n={4} />.</>,
        shots: [{ src: 'enfant-2-formulaire', alt: 'Fenêtre « Ajouter un enfant »' }],
      },
      {
        title: 'Passez d\'une liste à l\'autre',
        text: <>Les pastilles <N n={1} /> en haut de la page passent de votre liste à celle de votre enfant. Ici, les achats sont <strong>toujours cachés</strong> : vous pouvez remplir sa liste à côté de lui. Pour voir ce qui a été acheté, ou offrir vous-même un cadeau (<strong>Je l'offre</strong>), touchez <strong>voir les achats</strong> <N n={2} />.</>,
        shots: [{ src: 'enfant-3-liste', alt: 'La liste de Tom, avec les pastilles Moi et Tom' }],
      },
      {
        title: '« Pour qui ? »',
        text: <>Quand vous ajoutez une envie, depuis le site, l'extension ou le bouton Partager d'une appli, choisissez la liste <N n={1} /> : la vôtre ou celle de votre enfant. Le site retient la dernière utilisée.</>,
        shots: [{ src: 'enfant-4-pour-qui', alt: 'Formulaire d\'ajout avec « Pour qui ? »' }],
      },
      {
        title: 'À deux parents, puis à l\'enfant',
        text: <>Sur la liste de votre enfant, le menu <strong>⋯</strong> propose <strong>Partager la gestion</strong> : l'autre parent la gère avec vous et la montre dans ses propres événements. Quand votre enfant a son adresse e-mail, <strong>Donner à … sa propre liste</strong> lui envoie une invitation : quand il l'accepte, la liste devient la sienne, avec ses envies, et ce qui a été acheté reste une surprise.</>,
      },
    ],
  },
  {
    id: 'reglages', icon: 'sparkles', title: 'Réglages et compte',
    intro: <>Le menu ☰ en haut à droite regroupe votre profil et vos réglages.</>,
    steps: [
      {
        title: 'Le menu du compte',
        text: <><strong>Mon profil</strong> pour votre nom, votre e-mail et votre mot de passe ; <strong>Apparence</strong>, <strong>Comment ça marche</strong>, <strong>Extension</strong> et <strong>API</strong> ; et <strong>Se déconnecter</strong>, qui ne déconnecte que cet appareil.</>,
        shots: [{ src: 'reglages-1-menu', alt: 'Menu du compte ouvert' }],
      },
      {
        title: 'Choisissez votre apparence',
        text: <>Cinq styles au choix : Classique, Menthe, Nuit (sombre), Fête et Doodle. Le choix est gardé sur cet appareil.</>,
        shots: [{ src: 'reglages-2-apparence', alt: 'Choix de l\'apparence' }],
      },
    ],
  },
]

/** Captures « ordinateur » sur grand écran, « téléphone » sur mobile (repères calculés par scripts/captures-aide.mjs) */
const WIDE = '(min-width: 821px)'
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches)
  useEffect(() => {
    const m = window.matchMedia(WIDE)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

function Capture({ shot, wide }: { shot: Shot; wide: boolean }) {
  const fmt = wide ? 'desktop' : 'phone'
  const marks = ((MARKS as Record<string, Record<string, Mark[]>>)[shot.src]?.[fmt]) ?? []
  const screen = (
    <div className="help-screen">
      <img src={`${import.meta.env.BASE_URL}aide/${shot.src}-${fmt}.webp`} alt={shot.alt} loading="lazy" width={wide ? 1024 : 390} height={wide ? 680 : 844} />
      {marks.map(m => <span key={m.n} className="help-mark" style={{ left: `${m.x}%`, top: `${m.y}%` }} aria-hidden>{m.n}</span>)}
    </div>
  )
  return wide ? (
    <figure className="help-browser">
      <div className="help-browser-bar" aria-hidden><i /><i /><i /><span>iwantthis.gift</span></div>
      {screen}
    </figure>
  ) : <figure className="help-phone">{screen}</figure>
}

export default function Help() {
  const [params, setParams] = useSearchParams()
  const current = SECTIONS.find(s => s.id === params.get('s') && !s.soon) ?? SECTIONS[0]
  const wide = useWide()
  useEffect(() => { window.scrollTo({ top: 0 }) }, [current.id])
  const go = (id: string) => setParams({ s: id })
  const idx = SECTIONS.indexOf(current)
  const next = SECTIONS.slice(idx + 1).find(s => !s.soon)
  const prev = [...SECTIONS.slice(0, idx)].reverse().find(s => !s.soon)

  return (
    <div className="help">
      <div className="help-top">
        <h1>Comment ça marche</h1>
        <p className="muted">Tout I Want This, étape par étape.</p>
      </div>
      <div className="help-layout">
        <nav className="help-nav" aria-label="Étapes">
          {SECTIONS.map((s, i) => (
            <button key={s.id} type="button" className={`help-tab${s.id === current.id ? ' on' : ''}`} disabled={s.soon}
              aria-current={s.id === current.id ? 'page' : undefined} onClick={() => go(s.id)}>
              <span className="help-num">{i + 1}</span>
              <span className="help-tab-label">{s.title}</span>
              {s.soon && <span className="help-soon">bientôt</span>}
            </button>
          ))}
        </nav>
        <article className="help-body">
          <header className="help-head">
            <span className="help-ico"><Icon name={current.icon} size={22} /></span>
            <div>
              <p className="help-kicker">Étape {idx + 1}</p>
              <h2>{current.title}</h2>
            </div>
          </header>
          <p className="help-intro">{current.intro}</p>
          {current.steps.map((st, i) => (
            <section key={i} className="help-step">
              <div className="help-text">
                <h3><span className="help-stepnum">{i + 1}</span>{st.title}</h3>
                <p>{st.text}</p>
              </div>
              {st.shots?.map(sh => <Capture key={sh.src} shot={sh} wide={wide} />)}
            </section>
          ))}
          <div className="help-pager">
            {prev ? <button type="button" className="btn" onClick={() => go(prev.id)}>← {prev.title}</button> : <span />}
            {next ? <button type="button" className="btn btn-primary" onClick={() => go(next.id)}>{next.title} →</button> : <Link className="btn btn-primary" to="/">Aller à ma liste</Link>}
          </div>
        </article>
      </div>
    </div>
  )
}
