import {
  calculerSerie,
  moucheAutorisee,
  strategiePour,
  valeursSaisissables,
  type SerieCalculee,
  type TypeSerie,
} from '@tirscore/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  api,
  type DetailStand,
  type EngagementDetail,
  type LigneTableauDeBord,
  type ReponseSoumission,
} from '../api/client.js';
import { envoyerSerie } from '../api/file-attente.js';
import { ChampNombre, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';

/** Un téléphone sert un stand pendant toute la vague : inutile de le redemander à chaque fois. */
const CLE_STAND = 'tirscore.stand-saisie';

/**
 * Saisie au pas de tir (§6.2).
 *
 * La compétition active et le match actif du stand étant connus, l'opérateur n'a qu'à désigner un
 * poste : c'est ce qu'il a sous les yeux. Le nom du tireur sert à confirmer, jamais à choisir.
 */
export function Saisie() {
  const { competition, chargement: chargementContexte } = useCompetitionActive();
  const stands = useChargement(() => api.contexte.stands(), [competition?.id]);
  const [standId, setStandId] = useState<number | null>(() => {
    const memorise = window.localStorage.getItem(CLE_STAND);
    return memorise === null ? null : Number(memorise);
  });
  const [engagementId, setEngagementId] = useState<number | null>(null);

  /*
   * Le détail du stand est chargé ici, et non dans la grille des postes, parce que les deux écrans
   * en ont besoin : la grille pour l'afficher, la saisie pour nommer le poste courant et passer au
   * suivant. `EngagementDetail` ne porte ni numéro de poste ni nom de tireur.
   */
  const detail = useChargement(
    () => (standId === null ? Promise.resolve(null) : api.contexte.stand(standId)),
    [standId],
  );

  function choisirStand(id: number | null) {
    setStandId(id);
    setEngagementId(null);
    if (id === null) window.localStorage.removeItem(CLE_STAND);
    else window.localStorage.setItem(CLE_STAND, String(id));
  }

  if (chargementContexte || (stands.chargement && !stands.donnees)) return <Chargement />;

  if (!competition) {
    return (
      <Page classe="saisie" titre="Saisie">
        <EtatVide message="Aucune compétition active.">
          <Link className="bouton" to="/configuration/competitions">
            Désigner une compétition
          </Link>
        </EtatVide>
      </Page>
    );
  }

  const liste = stands.donnees?.stands ?? [];
  const choisi = liste.find((s) => s.stand.id === standId) ?? null;

  if (!choisi) {
    return (
      <Page classe="saisie" titre="Saisie" description="Choisir le stand servi par ce téléphone.">
        <MessageErreur message={stands.erreur} />
        <div className="segments">
          {liste.map((resume) => (
            <button
              key={resume.stand.id}
              type="button"
              className="segment"
              onClick={() => choisirStand(resume.stand.id)}
            >
              <span className="titre-segment">{resume.stand.nom}</span>
              <span className="sourdine">
                {resume.match
                  ? `${formaterMoment(resume.match.moment)} · ${resume.nbEngagements} tireurs`
                  : 'aucun match en cours'}
              </span>
            </button>
          ))}
        </div>
        {liste.length === 0 && <EtatVide message="Aucun stand enregistré." />}
      </Page>
    );
  }

  if (detail.chargement && !detail.donnees) return <Chargement />;
  if (detail.erreur) return <MessageErreur message={detail.erreur} />;
  if (!detail.donnees) return null;

  const stand = detail.donnees;
  // L'ordre des postes est celui du pas de tir : c'est lui que suit la navigation.
  const postes = [...stand.lignes].sort((a, b) => a.posteNumero - b.posteNumero);

  /** Revenir à la grille : la recharger, l'avancement des postes vient d'être modifié. */
  function retourALaGrille() {
    setEngagementId(null);
    detail.recharger();
  }

  if (engagementId !== null) {
    const index = postes.findIndex((p) => p.engagementId === engagementId);
    const courant = postes[index];

    // Bouclage : après le dernier poste on revient au premier. C'est le geste réel d'une vague,
    // où l'on refait le tour des tireurs à chaque série.
    const decaler = (pas: number) =>
      setEngagementId(postes[(index + pas + postes.length) % postes.length]!.engagementId);

    return (
      // La clé remonte le composant à chaque poste. Il tient son jeton de version dans une `ref` :
      // le garder monté d'un poste à l'autre le ferait écrire avec le jeton du précédent, soit
      // exactement le conflit que la concurrence optimiste doit détecter (§6.3). Le remontage
      // déclenche aussi le nettoyage qui envoie la dernière frappe avant de quitter.
      <SaisieSerie
        key={engagementId}
        engagementId={engagementId}
        poste={courant ?? null}
        seul={postes.length < 2}
        onRetour={retourALaGrille}
        onPrecedent={() => decaler(-1)}
        onSuivant={() => decaler(1)}
      />
    );
  }

  return (
    <ChoixPoste
      stand={stand}
      postes={postes}
      onChangerStand={() => choisirStand(null)}
      onChoisir={setEngagementId}
    />
  );
}

/** Grille des postes du match actif : elle annonce aussi ce qui reste à saisir. */
function ChoixPoste({
  stand,
  postes,
  onChangerStand,
  onChoisir,
}: {
  stand: DetailStand;
  /** Déjà triés par numéro de poste — le même ordre que suit la navigation à la saisie. */
  postes: LigneTableauDeBord[];
  onChangerStand: () => void;
  onChoisir: (engagementId: number) => void;
}) {
  return (
    <Page classe="saisie" titre={stand.stand.nom}>
      <div className="fil">
        {stand.match ? (
          <>
            <b>{formaterMoment(stand.match.moment)}</b>
            <span>·</span>
            <span>{stand.match.disciplines.join(', ')}</span>
          </>
        ) : (
          <b>Aucun match en cours</b>
        )}
        <button type="button" className="fantome" onClick={onChangerStand}>
          Changer de stand
        </button>
      </div>

      {!stand.match ? (
        <EtatVide
          message={
            stand.prochain
              ? `Prochain match : ${formaterMoment(stand.prochain.moment)}.`
              : 'Aucun match programmé sur ce stand.'
          }
        />
      ) : postes.length === 0 ? (
        <EtatVide message="Aucun tireur engagé sur ce match." />
      ) : (
        <ul className="grille-postes-saisie">
          {postes.map((ligne) => (
            <li key={ligne.engagementId}>
              <button
                type="button"
                className="poste poste--occupe"
                onClick={() => onChoisir(ligne.engagementId)}
              >
                <span className="numero">Poste {ligne.posteNumero}</span>
                <span className="nom">
                  {ligne.tireur.nom} {ligne.tireur.prenom}
                </span>
                <span className="progression">
                  {ligne.series.map((s) => (
                    <i
                      key={s.ordre}
                      className={s.complete ? 'faite' : s.entame ? 'cours' : undefined}
                    />
                  ))}
                </span>
                <span className="sourdine">{aSaisir(ligne)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

/** Ce qui reste à faire sur ce poste, en toutes lettres. */
function aSaisir(ligne: LigneTableauDeBord): string {
  const prochaine = ligne.series.find((s) => !s.complete);
  if (!prochaine) return `${ligne.total} · terminé`;
  return `${ligne.total} · série ${prochaine.ordre} à saisir`;
}

/** Une série du groupe en cours de saisie, telle que l'écran la tient avant enregistrement. */
interface SerieLocale {
  ordre: number;
  valeurs: Array<number | null>;
  /** Mouches alignées sur `valeurs` : sur cible entière, la valeur ne peut pas les coder. */
  mouches: boolean[];
  temps: number | null;
}

/** Délai de repli d'une salve de taps en un seul envoi. */
const DELAI_ENREGISTREMENT = 500;

function SaisieSerie({
  engagementId,
  poste,
  seul,
  onRetour,
  onPrecedent,
  onSuivant,
}: {
  engagementId: number;
  /** Poste et tireur servis, pour que l'opérateur sache sur qui il écrit. */
  poste: LigneTableauDeBord | null;
  /** Un seul tireur engagé : il n'y a nulle part où aller. */
  seul: boolean;
  onRetour: () => void;
  onPrecedent: () => void;
  onSuivant: () => void;
}) {
  const [engagement, setEngagement] = useState<EngagementDetail | null>(null);
  const [groupe, setGroupe] = useState<SerieLocale[]>([]);
  const [etat, setEtat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  /*
   * L'enregistrement est automatique et différé : au moment où il part, l'état React de la frappe
   * qui l'a déclenché n'est pas encore rendu. Ces références portent donc la version fraîche de ce
   * que l'envoi doit lire — le groupe saisi, le jeton de version, les séries restant à écrire.
   */
  const groupeRef = useRef<SerieLocale[]>([]);
  const versionRef = useRef(0);
  const attenteRef = useRef(new Set<number>());
  const minuterieRef = useRef<number | null>(null);
  const envoiEnCoursRef = useRef(false);

  function ouvrir(ordreVise?: number) {
    api.engagements
      .lire(engagementId)
      .then((detail) => {
        setEngagement(detail);
        versionRef.current = detail.version;
        setErreur(null);
        const ordre =
          ordreVise ?? (detail.series.find((s) => !s.complete) ?? detail.series[0])?.ordre ?? 1;
        appliquer(detail, groupeDe(detail, ordre));
      })
      .catch((e: unknown) => setErreur(messageDErreur(e)));
  }

  useEffect(ouvrir, [engagementId]);

  // Dernière frappe non encore partie : la vider en quittant le poste, sinon elle serait perdue.
  useEffect(() => () => void vider(), [engagementId]);

  function appliquer(detail: EngagementDetail, ordres: number[]) {
    const local = ordres.flatMap((ordre) => {
      const serie = detail.series.find((s) => s.ordre === ordre);
      return serie
        ? [
            {
              ordre,
              valeurs: serie.coups.map((c) => c.valeur),
              mouches: serie.coups.map((c) => c.estMouche),
              temps: serie.temps,
            },
          ]
        : [];
    });
    groupeRef.current = local;
    setGroupe(local);
    setEtat(null);
  }

  /** Le groupe qui contient cette série ; la série seule si la discipline n'apparie rien. */
  function groupeDe(detail: EngagementDetail, ordre: number): number[] {
    return detail.groupesSaisie.find((g) => g.includes(ordre)) ?? [ordre];
  }

  function modifier(ordre: number, champs: Partial<SerieLocale>) {
    const suivant = groupeRef.current.map((s) => (s.ordre === ordre ? { ...s, ...champs } : s));
    groupeRef.current = suivant;
    setGroupe(suivant);
    planifier(ordre);
  }

  /**
   * Vide tous les coups du groupe : reprendre une série entière est un geste, pas dix.
   *
   * Une écriture par série — sur une paire, ce sont deux requêtes. C'est `vider()` qui les
   * sérialise : chacune incrémente le jeton de version, et deux envois simultanés partiraient avec
   * le même (§6.3).
   */
  function toutEffacer() {
    const suivant = groupeRef.current.map((s) => ({
      ...s,
      valeurs: s.valeurs.map(() => null),
      mouches: s.mouches.map(() => false),
    }));
    groupeRef.current = suivant;
    setGroupe(suivant);
    for (const serie of suivant) planifier(serie.ordre);
  }

  /** Note la série à écrire et repousse l'envoi : une salve de taps ne fait qu'une requête. */
  function planifier(ordre: number) {
    attenteRef.current.add(ordre);
    setEtat('Enregistrement…');
    if (minuterieRef.current !== null) window.clearTimeout(minuterieRef.current);
    minuterieRef.current = window.setTimeout(() => void vider(), DELAI_ENREGISTREMENT);
  }

  /**
   * Écrit les séries en attente, une à la fois.
   *
   * La sérialisation n'est pas un détail : chaque écriture incrémente le jeton de version, et deux
   * envois simultanés partiraient avec le même jeton — le second serait refusé en conflit (§6.3).
   */
  async function vider() {
    if (minuterieRef.current !== null) {
      window.clearTimeout(minuterieRef.current);
      minuterieRef.current = null;
    }
    if (envoiEnCoursRef.current) return; // l'envoi en cours reprendra la suite en terminant
    const ordres = [...attenteRef.current];
    if (ordres.length === 0) return;
    attenteRef.current.clear();
    envoiEnCoursRef.current = true;

    try {
      for (const ordre of ordres) {
        const serie = groupeRef.current.find((s) => s.ordre === ordre);
        if (!serie) continue;
        const { confirmee, reponse } = await envoyerSerie(engagementId, ordre, {
          valeurs: serie.valeurs,
          mouches: serie.mouches,
          temps: serie.temps,
          version: versionRef.current,
        });
        if (confirmee && reponse) {
          versionRef.current = reponse.version;
          absorber(reponse);
          setEtat('Enregistré');
        } else {
          setEtat('En attente — renvoi à la reconnexion');
        }
      }
      setErreur(null);
    } catch (e: unknown) {
      setEtat(null);
      setErreur(messageDErreur(e));
    } finally {
      envoiEnCoursRef.current = false;
      // Des frappes sont arrivées pendant l'envoi : les écrire à leur tour.
      if (attenteRef.current.size > 0) void vider();
    }
  }

  /** Reprend les totaux recalculés par le serveur, sans relire tout l'engagement. */
  function absorber(reponse: ReponseSoumission) {
    setEngagement((precedent) =>
      precedent === null
        ? precedent
        : {
            ...precedent,
            version: reponse.version,
            total: reponse.total,
            complete: reponse.complete,
            phases: reponse.phases,
            series: reponse.serie
              ? precedent.series.map((s) => (s.ordre === reponse.serie!.ordre ? reponse.serie! : s))
              : precedent.series,
          },
    );
  }

  function revenir() {
    void vider();
    onRetour();
  }

  if (!engagement) return <Chargement />;
  if (groupe.length === 0) return <EtatVide message="Cet engagement n’a aucune série." />;

  const ordres = groupe.map((s) => s.ordre);

  function typeDe(ordre: number) {
    const serie = engagement?.series.find((s) => s.ordre === ordre);
    return engagement?.typesSerie.find((t) => t.id === serie?.typeSerieId) ?? null;
  }

  return (
    // Sans titre : l'espace vertical sert mieux le clavier, et les pastilles de séries disent déjà
    // quel groupe est en cours.
    <Page classe="saisie saisie--tirs">
      {/* `fil--serre` : ce bandeau ne se replie pas. Le total doit rester sur la ligne, c'est le
          nom du tireur qui se tronque quand la place manque. */}
      <div className="fil fil--serre">
        {/* Une flèche pleine, distincte des chevrons de navigation qui la suivent : les deux gestes
            ne mènent pas au même endroit. */}
        <button type="button" className="fantome" aria-label="Retour aux postes" onClick={revenir}>
          ←
        </button>

        {/* Pendant une vague, on parcourt les postes dans l'ordre, série après série : y aller
            directement évite l'aller-retour par la grille à chaque tireur. */}
        <span className="navigation-postes">
          <button
            type="button"
            className="fantome"
            disabled={seul}
            aria-label="Poste précédent"
            onClick={onPrecedent}
          >
            ‹
          </button>
          {poste ? (
            <>
              <b className="poste-courant">P{poste.posteNumero}</b>
              {/* Seul le nom se tronque : le numéro de poste est ce qui identifie la cible. */}
              <span className="tireur-courant">
                {poste.tireur.nom} {poste.tireur.prenom}
              </span>
            </>
          ) : (
            <b className="poste-courant">Poste inconnu</b>
          )}
          <button
            type="button"
            className="fantome"
            disabled={seul}
            aria-label="Poste suivant"
            onClick={onSuivant}
          >
            ›
          </button>
        </span>

        <span className="total">{engagement.total}</span>
      </div>

      <MessageErreur message={erreur} />

      <Carte>
        <NavigationSeries
          engagement={engagement}
          ordresCourants={ordres}
          onChoisir={(choisis) => {
            void vider();
            appliquer(engagement, choisis);
          }}
        />

        {/* Remonter le clavier à chaque changement de groupe replace le curseur au premier coup. */}
        <ClavierSerie
          key={ordres.join('-')}
          groupe={groupe}
          typeDe={typeDe}
          onPoser={(ordre, index, valeur) => {
            const serie = groupeRef.current.find((s) => s.ordre === ordre);
            if (!serie) return;
            const valeurs = [...serie.valeurs];
            valeurs[index] = valeur;
            // Changer la valeur d'un coup lui retire sa mouche : elle portait sur l'ancien impact.
            const mouches = [...serie.mouches];
            mouches[index] = false;
            modifier(ordre, { valeurs, mouches });
          }}
          onBasculerMouche={(ordre, index) => {
            const serie = groupeRef.current.find((s) => s.ordre === ordre);
            if (!serie) return;
            const mouches = [...serie.mouches];
            mouches[index] = !mouches[index];
            modifier(ordre, { mouches });
          }}
          onToutEffacer={toutEffacer}
        />

        {groupe.map((serie) =>
          typeDe(serie.ordre)?.scoringConfig.tempsRequis ? (
            <ChampNombre
              key={serie.ordre}
              libelle={
                groupe.length > 1 ? `Temps de la série ${serie.ordre} (s)` : 'Temps de la série (s)'
              }
              valeur={serie.temps}
              onChange={(temps) => modifier(serie.ordre, { temps })}
              min={0}
              pas={0.01}
              aide="Le score est points ÷ temps"
            />
          ) : null,
        )}

        {etat && <p className="etat-envoi">{etat}</p>}
      </Carte>
    </Page>
  );
}

/** `1` pour une série seule, `1–2` pour une paire. */
function libelleGroupe(ordres: number[]): string {
  return ordres.join('–');
}

/**
 * Pastilles des séries, regroupées par phase quand la discipline en définit (§9).
 * Le sous-total accompagne le libellé : c'est ce qu'on annonce au tireur en fin de groupe.
 */
function NavigationSeries({
  engagement,
  ordresCourants,
  onChoisir,
}: {
  engagement: EngagementDetail;
  ordresCourants: number[];
  onChoisir: (ordres: number[]) => void;
}) {
  const courant = ordresCourants.join('-');

  const puce = (ordres: number[]) => {
    const series = ordres.flatMap((o) => engagement.series.find((s) => s.ordre === o) ?? []);
    const faite = series.length > 0 && series.every((s) => s.complete);
    const cle = ordres.join('-');
    return (
      <button
        key={cle}
        type="button"
        className={cle === courant ? 'puce actif' : faite ? 'puce faite' : 'puce'}
        onClick={() => onChoisir(ordres)}
      >
        {libelleGroupe(ordres)}
      </button>
    );
  };

  if (engagement.phases.length === 0) {
    return <nav className="series">{engagement.groupesSaisie.map(puce)}</nav>;
  }

  return (
    <div className="phases">
      {engagement.phases.map((phase) => (
        <div key={phase.ordre} className="phase">
          <div className="phase-tete">
            <span className="phase-nom">{phase.nom}</span>
            {/* Le nombre seul : au pas de tir, on le lit d'un regard. L'avancement de la phase se
                voit aux pastilles justes en dessous. */}
            <span className="phase-total">{phase.total}</span>
          </div>
          {/* Un groupe se range dans la phase de sa première série, même s'il la déborde. */}
          <nav className="series">
            {engagement.groupesSaisie
              .filter((ordres) => phase.ordresSeries.includes(ordres[0]!))
              .map(puce)}
          </nav>
        </div>
      ))}
    </div>
  );
}

/**
 * Clavier de valeurs dérivé du type de série : les valeurs proposées sont exactement celles que le
 * `scoringConfig` autorise. Aucune règle de saisie n'est réécrite ici.
 *
 * Le curseur court sur **tout le groupe** : sur une paire, l'avance automatique franchit la
 * frontière entre les deux séries sans geste supplémentaire. Le composant est remonté à chaque
 * changement de groupe, ce qui replace le curseur sur le premier coup.
 */
function ClavierSerie({
  groupe,
  typeDe,
  onPoser,
  onBasculerMouche,
  onToutEffacer,
}: {
  groupe: SerieLocale[];
  /** Le type complet, et non son seul `scoringConfig` : le total a besoin de la famille de score
   *  et de `nbCoupsRetenus` — sans quoi un TAR 13/10 compterait ses treize coups. */
  typeDe: (ordre: number) => TypeSerie | null;
  onPoser: (ordre: number, index: number, valeur: number | null) => void;
  onBasculerMouche: (ordre: number, index: number) => void;
  onToutEffacer: () => void;
}) {
  // Les coups des séries du groupe mis bout à bout : le curseur ne connaît que cette suite.
  const emplacements = groupe.flatMap((serie) =>
    serie.valeurs.map((valeur, index) => ({
      ordre: serie.ordre,
      index,
      valeur,
      mouche: serie.mouches[index] ?? false,
    })),
  );
  const [coupActif, setCoupActif] = useState(0);
  const actif = emplacements[coupActif];
  const scoringConfig = actif ? (typeDe(actif.ordre)?.scoringConfig ?? null) : null;
  const valeurs = scoringConfig ? valeursSaisissables(scoringConfig.valeurs) : null;

  /**
   * Coup que le bouton mouche marquera : **le dernier saisi**.
   *
   * La mouche s'annonce après la valeur, or poser une valeur avance le curseur : au moment du tap,
   * le curseur est déjà sur l'emplacement suivant, encore vide. On vise donc celui d'avant — sauf
   * si l'opérateur a sélectionné lui-même un coup déjà renseigné, pour le corriger.
   */
  const cibleMouche = actif?.valeur != null ? actif : emplacements[coupActif - 1];
  // Sa propre configuration, et non celle du curseur : sur une paire, les deux séries du groupe
  // peuvent être de types différents. La règle vient du moteur partagé, l'écran ne la redit pas.
  const configMouche = cibleMouche ? (typeDe(cibleMouche.ordre)?.scoringConfig ?? null) : null;
  const mouchePossible =
    configMouche !== null && moucheAutorisee(cibleMouche?.valeur ?? null, configMouche);

  /**
   * La série calculée ici et maintenant.
   *
   * `calculerSerie` est la fonction du moteur partagé — celle-là même que le serveur appelle. Rien
   * n'est donc réécrit : c'est la seule implémentation de la règle, invoquée plus tôt. Le total
   * suit la frappe au lieu d'attendre le report d'enregistrement puis l'aller-retour serveur.
   *
   * La série entière et non son seul total : l'agrégation du groupe a besoin de sa famille.
   */
  function calculerLocale(serie: SerieLocale): SerieCalculee | null {
    const type = typeDe(serie.ordre);
    if (!type) return null;
    return calculerSerie({
      ordre: serie.ordre,
      typeSerie: type,
      temps: serie.temps,
      // Seul `phasesDe` s'en sert : sans effet sur le total d'une série.
      phase: null,
      coups: serie.valeurs.map((valeur, index) => ({
        ordre: index + 1,
        valeur,
        mouche: serie.mouches[index] ?? false,
      })),
    });
  }

  /**
   * Un seul total pour le groupe, et non un par série.
   *
   * Sur une paire, aucune des deux séries prise seule n'est le nombre qu'on annonce au tireur :
   * c'est leur somme, que l'opérateur devait jusqu'ici faire de tête. Sur une série non appariée,
   * le groupe se réduit à elle et rien ne change.
   *
   * L'agrégation passe par la stratégie de la famille, comme le sous-total de phase (`phasesDe`) et
   * le total du match (`calculerEngagement`) : chaque famille arrondit son agrégat à sa façon, et
   * sommer à la main donnerait un troisième nombre, différent des deux autres à l'écran. La famille
   * est celle de la première série, convention que ces deux fonctions appliquent déjà — une paire
   * peut mêler deux types de série.
   */
  const ordres = groupe.map((s) => s.ordre);
  const calculees = groupe.flatMap((s) => calculerLocale(s) ?? []);
  const totalGroupe =
    calculees.length === 0 ? null : strategiePour(calculees[0]!.famille).totalEngagement(calculees);

  function poser(valeur: number | null) {
    if (!actif) return;
    onPoser(actif.ordre, actif.index, valeur);
    // La saisie avance seule : l'opérateur enchaîne les coups sans lever le pouce.
    setCoupActif((precedent) => Math.min(precedent + 1, emplacements.length - 1));
  }

  /** Marque le dernier coup saisi, sans avancer le curseur : la mouche ne consomme pas d'emplacement. */
  function basculerMouche() {
    if (!cibleMouche || !mouchePossible) return;
    onBasculerMouche(cibleMouche.ordre, cibleMouche.index);
  }

  /**
   * Vide toute la série, ou la paire.
   *
   * Le bouton est voisin des touches de valeurs : un pouce qui dérape coûterait la feuille du
   * tireur. D'où la confirmation — mais seulement s'il y a quelque chose à perdre, une série
   * vierge n'ayant rien à annoncer.
   */
  function toutEffacer() {
    const saisis = emplacements.filter((e) => e.valeur !== null).length;
    const quoi =
      ordres.length > 1 ? `des séries ${libelleGroupe(ordres)}` : `de la série ${ordres[0]}`;

    if (saisis > 0 && !window.confirm(`Effacer les ${saisis} coups ${quoi} ?`)) return;

    onToutEffacer();
    // Le clavier n'est remonté qu'au changement de groupe : sans cela, le curseur resterait où il
    // était alors que tout est redevenu vide.
    setCoupActif(0);
  }

  let debut = 0;
  return (
    <>
      {/* Le total du groupe, en tête de ce qu'il totalise. Le libellé n'apparaît que sur une paire :
          seule, la série ne souffre d'aucune ambiguïté. */}
      <div className="entete-serie">
        {groupe.length > 1 && <span className="aide">Séries {libelleGroupe(ordres)}</span>}
        <span className="serie-total">{totalGroupe}</span>
      </div>

      {groupe.map((serie) => {
        const decalage = debut;
        debut += serie.valeurs.length;
        return (
          <div key={serie.ordre}>
            {/* Le curseur court d'une grille à l'autre sans rupture visible : sur une paire, seule
                l'étiquette dit laquelle est laquelle — comme le font les champs de temps plus bas. */}
            {groupe.length > 1 && (
              <div className="entete-serie">
                <span className="aide">Série {serie.ordre}</span>
              </div>
            )}
            <ol className="coups">
              {serie.valeurs.map((valeur, index) => (
                <li key={index}>
                  <button
                    type="button"
                    className={decalage + index === coupActif ? 'coup actif' : 'coup'}
                    onClick={() => setCoupActif(decalage + index)}
                  >
                    {valeur ?? '·'}
                    {/* La mouche se lit sur la pastille : c'est là que l'opérateur relit sa série
                        avant de la valider, pas dans le clavier. */}
                    {serie.mouches[index] && <span className="coup-mouche">✻</span>}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        );
      })}

      <div className="clavier">
        {valeurs === null ? (
          // Domaine trop large pour un clavier : saisie numérique libre.
          <input
            type="number"
            inputMode="decimal"
            onChange={(e) => poser(e.target.value === '' ? null : Number(e.target.value))}
          />
        ) : (
          [...valeurs].reverse().map((valeur) => (
            <button key={valeur} type="button" onClick={() => poser(valeur)}>
              {valeur}
            </button>
          ))
        )}
        {/* N'apparaît que si le type de série saisit la mouche : ailleurs, elle se déduit de la
            valeur ou n'existe pas, et une touche inerte encombrerait le pouce. */}
        {actif && typeDe(actif.ordre)?.scoringConfig.mouche.type === 'saisie' && (
          <button
            type="button"
            className={cibleMouche?.mouche ? 'mouche posee' : 'mouche'}
            disabled={!mouchePossible}
            onClick={basculerMouche}
          >
            ✻
          </button>
        )}
        <button type="button" className="effacer" onClick={toutEffacer}>
          effacer
        </button>
      </div>
    </>
  );
}
