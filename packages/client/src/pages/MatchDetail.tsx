import { Fragment, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { api, type EngagementListe, type Poste, type Tireur } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import {
  BarreActions,
  ChampNombre,
  ChampSelection,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';
import { formaterMoment, FormulaireMatch } from './Matchs.js';
import { FormulaireTireur } from './Tireurs.js';

/**
 * Feuille d'un match : plan des postes et affectation des tireurs, les disciplines proposées étant
 * rappelées en en-tête.
 *
 * C'est l'écran de préparation d'avant-tir : un poste est occupé par un seul tireur (un match =
 * une vague), et la discipline choisie doit être proposée par le match (§4.3).
 */
export function MatchDetailPage() {
  const { id } = useParams();
  const matchId = Number(id);

  const match = useChargement(() => api.matchs.lire(matchId), [matchId]);
  const engagements = useChargement(() => api.matchs.engagements(matchId), [matchId]);
  const tireurs = useChargement(() => api.tireurs.lister());
  const competitions = useChargement(() => api.competitions.lister());
  const stands = useChargement(() => api.stands.lister());
  const disciplines = useChargement(() => api.disciplines.lister());
  // Un tireur est rattaché à un club : sans eux, le panneau ne peut pas en créer un.
  const clubs = useChargement(() => api.clubs.lister());

  // L'identifiant seul, et non le poste : le panneau se rend dans la grille, où le poste est déjà en
  // main. Un instantané de moins à tenir à jour au rechargement.
  const [posteOuvert, setPosteOuvert] = useState<number | null>(null);
  const [editeMatch, setEditeMatch] = useState(false);

  if (match.chargement && !match.donnees) return <Chargement />;
  if (match.erreur) return <MessageErreur message={match.erreur} />;
  if (!match.donnees) return <EtatVide message="Match introuvable." />;

  const detail = match.donnees;
  const liste = engagements.donnees ?? [];
  const parPoste = new Map(liste.map((e) => [e.posteId, e]));
  const engages = new Set(liste.map((e) => e.tireurId));

  function rafraichir() {
    match.recharger();
    engagements.recharger();
    setPosteOuvert(null);
  }

  return (
    <Page
      titre={formaterMoment(detail.moment)}
      description={detail.disciplines.map((discipline) => discipline.nom).join(', ')}
      action={
        <div className="colonne-actions">
          <Link className="bouton" to="/matchs">
            Tableau de bord
          </Link>
          <Link className="bouton" to="/matchs/tous">
            Tous les matchs
          </Link>
          <button type="button" onClick={() => setEditeMatch((o) => !o)}>
            {editeMatch ? 'Fermer' : 'Modifier le match'}
          </button>
        </div>
      }
    >
      {editeMatch && (
        <FormulaireMatch
          match={{
            id: detail.id,
            competitionId: detail.competitionId,
            standId: detail.standId,
            moment: detail.moment,
            libelleCreneau: detail.libelleCreneau,
            epingle: detail.epingle,
            competitionNom: detail.competition.nom,
            standNom: detail.stand.nom,
          }}
          disciplinesActuelles={detail.disciplines.map((d) => d.id)}
          competitions={competitions.donnees ?? []}
          stands={stands.donnees ?? []}
          disciplines={(disciplines.donnees ?? []).map((d) => ({ id: d.id, nom: d.nom }))}
          onTermine={() => {
            setEditeMatch(false);
            rafraichir();
          }}
          onAnnule={() => setEditeMatch(false)}
        />
      )}

      <Carte titre={`Postes — ${liste.length} / ${detail.postes.length} occupés`}>
        <MessageErreur message={engagements.erreur} />
        <ul className="plan">
          {detail.postes.map((poste) => {
            const engagement = parPoste.get(poste.id);
            const ouvert = posteOuvert === poste.id;
            const classes = ['poste', engagement ? 'poste--occupe' : 'poste--libre'];
            if (ouvert) classes.push('poste--ouvert');
            return (
              // Le poste et son panneau sont deux cases de la grille, pas une : le poste garde sa
              // taille et se marque au fond bleu, le panneau prend la rangée qui suit. La `key` du
              // fragment porte les deux, ce qui remonte le formulaire quand on change de poste.
              <Fragment key={poste.id}>
                <li>
                  <button
                    type="button"
                    className={classes.join(' ')}
                    aria-expanded={ouvert}
                    onClick={() => setPosteOuvert(ouvert ? null : poste.id)}
                  >
                    <span className="numero">{poste.numero}</span>
                    {engagement ? (
                      <>
                        <span className="nom">
                          {engagement.tireur.prenom} {engagement.tireur.nom}
                        </span>
                        <span className="secondaire">
                          {engagement.totalCalcule ?? '—'} · {engagement.disciplineNom}
                        </span>
                      </>
                    ) : (
                      <span className="nom">libre</span>
                    )}
                  </button>
                </li>

                {/* Le remontage n'est pas cosmétique : `AffectationPoste` n'initialise ses champs
                    qu'au montage. Rendu à position fixe, il gardait le tireur et la discipline du
                    poste précédent quand on passait de l'un à l'autre sans fermer. */}
                {ouvert && (
                  <li className="panneau-poste">
                    <AffectationPoste
                      matchId={matchId}
                      poste={poste}
                      engagement={engagement ?? null}
                      disciplines={detail.disciplines}
                      tireurs={(tireurs.donnees ?? []).filter(
                        (t) => !engages.has(t.id) || engagement?.tireurId === t.id,
                      )}
                      clubs={clubs.donnees ?? []}
                      // `rafraichir` ne recharge que le match et ses engagements : la liste des
                      // tireurs a son propre chargement, et le nouveau venu doit y entrer.
                      onTireurCree={tireurs.recharger}
                      onTermine={rafraichir}
                      onAnnule={() => setPosteOuvert(null)}
                    />
                  </li>
                )}
              </Fragment>
            );
          })}
        </ul>
      </Carte>
    </Page>
  );
}

function AffectationPoste({
  matchId,
  poste,
  engagement,
  disciplines,
  tireurs,
  clubs,
  onTireurCree,
  onTermine,
  onAnnule,
}: {
  matchId: number;
  poste: Poste;
  engagement: EngagementListe | null;
  disciplines: Array<{ id: number; nom: string }>;
  tireurs: Array<{ id: number; nom: string; prenom: string; licence: string }>;
  clubs: Array<{ id: number; nom: string }>;
  onTireurCree: () => void;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [tireurId, setTireurId] = useState(engagement?.tireurId ?? tireurs[0]?.id ?? 0);
  const [disciplineId, setDisciplineId] = useState(
    engagement?.disciplineId ?? disciplines[0]?.id ?? 0,
  );
  const [relais, setRelais] = useState<number | null>(engagement?.relais ?? null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [confirmerPerte, setConfirmerPerte] = useState<string | null>(null);
  const [creeTireur, setCreeTireur] = useState(false);
  /*
   * Le tireur qu'on vient de créer. Le parent recharge sa liste, mais de façon asynchrone : sans
   * ce report, la liste déroulante afficherait un instant une case vide — sa valeur pointant sur un
   * identifiant qu'aucune option ne porte encore.
   */
  const [nouveau, setNouveau] = useState<Tireur | null>(null);

  const changeDiscipline = engagement !== null && disciplineId !== engagement.disciplineId;
  const choix =
    nouveau && !tireurs.some((t) => t.id === nouveau.id) ? [...tireurs, nouveau] : tireurs;
  const sansClub = clubs.length === 0;

  /*
   * Le même appel sert dans les deux rendus du panneau — celui de l'affectation et celui du fichier
   * épuisé, où il est le plus utile. Une valeur et non un composant : déclaré ici, un composant
   * serait recréé à chaque rendu, donc remonté.
   */
  const boutonNouveauTireur = (
    <>
      <button type="button" onClick={() => setCreeTireur(true)} disabled={sansClub}>
        Nouveau tireur
      </button>
      {sansClub && <span className="aide">Créer d’abord un club : un tireur y est rattaché.</span>}
    </>
  );

  async function enregistrer(evenement: FormEvent, forcer = false) {
    evenement.preventDefault();
    setEnCours(true);
    setErreur(null);
    try {
      if (engagement) {
        await api.engagements.modifier(engagement.id, {
          tireurId,
          disciplineId,
          posteId: poste.id,
          relais,
          forcer,
        });
      } else {
        await api.matchs.engager(matchId, { tireurId, disciplineId, posteId: poste.id, relais });
      }
      onTermine();
    } catch (e: unknown) {
      // 409 : changer de discipline régénérerait la structure et perdrait les coups saisis.
      const details = e as { statut?: number; message?: string };
      if (details.statut === 409 && changeDiscipline) setConfirmerPerte(details.message ?? null);
      else setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  // Le formulaire prend toute la place du panneau : `AffectationPoste` est déjà un `<form>`, et
  // deux formulaires imbriqués sont invalides — sans compter les deux « Enregistrer » concurrents.
  if (creeTireur) {
    return (
      <FormulaireTireur
        tireur={null}
        clubs={clubs}
        onTermine={(cree) => {
          setNouveau(cree);
          setTireurId(cree.id);
          setCreeTireur(false);
          onTireurCree();
        }}
        onAnnule={() => setCreeTireur(false)}
      />
    );
  }

  if (choix.length === 0 && !engagement) {
    return (
      <Carte titre={`Poste ${poste.numero}`}>
        <p>Tous les tireurs sont déjà engagés sur ce match.</p>
        <BarreActions>
          {boutonNouveauTireur}
          <button type="button" onClick={onAnnule}>
            Fermer
          </button>
        </BarreActions>
      </Carte>
    );
  }

  return (
    <Carte
      titre={
        engagement ? `Poste ${poste.numero} — modifier l’affectation` : `Poste ${poste.numero}`
      }
    >
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampSelection
            libelle="Tireur"
            valeur={tireurId}
            options={choix.map((t) => ({
              valeur: t.id,
              libelle: `${t.prenom} ${t.nom} (${t.licence})`,
            }))}
            onChange={setTireurId}
          />
          <ChampSelection
            libelle="Discipline"
            valeur={disciplineId}
            options={disciplines.map((d) => ({ valeur: d.id, libelle: d.nom }))}
            onChange={setDisciplineId}
            aide="Parmi celles proposées par le match"
          />
          <ChampNombre
            libelle="Relais"
            valeur={relais}
            onChange={setRelais}
            min={1}
            aide="Facultatif"
          />
        </div>

        {/* Sous les champs, et non dans la barre du bas : c'est une porte de sortie vers un autre
            formulaire, pas une action sur celui-ci. Le tireur qui se présente au pas de tir sans
            être au fichier est le cas courant — l'envoyer en Configuration coûtait six écrans. */}
        {!confirmerPerte && <BarreActions>{boutonNouveauTireur}</BarreActions>}

        {confirmerPerte && (
          <div className="confirmation">
            <p>{confirmerPerte}</p>
            <p className="secondaire">
              La structure des séries sera régénérée depuis la nouvelle discipline.
            </p>
            <BarreActions>
              <button
                type="button"
                className="danger"
                disabled={enCours}
                onClick={(e) => void enregistrer(e, true)}
              >
                Changer quand même
              </button>
              <button type="button" onClick={() => setConfirmerPerte(null)}>
                Annuler
              </button>
            </BarreActions>
          </div>
        )}

        <MessageErreur message={erreur} />

        {!confirmerPerte && (
          <BarreActions>
            <button type="submit" className="principal" disabled={enCours}>
              {enCours ? 'Enregistrement…' : engagement ? 'Enregistrer' : 'Engager'}
            </button>
            <button type="button" onClick={onAnnule}>
              Annuler
            </button>
            {engagement && (
              <BoutonSuppression
                libelle={`l’engagement de ${engagement.tireur.prenom} ${engagement.tireur.nom}`}
                chargerImpact={() => api.engagements.impact(engagement.id)}
                supprimer={() => api.engagements.supprimer(engagement.id)}
                onSupprime={onTermine}
              />
            )}
          </BarreActions>
        )}
      </form>
    </Carte>
  );
}
