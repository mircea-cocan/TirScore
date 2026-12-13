import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, type DetailStand, type LigneTableauDeBord, type ResumeStand } from '../api/client.js';
import { MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';

/** Cadence du rafraîchissement : un écran de salle doit suivre le tir de près. */
const PERIODE_MS = 5_000;

export type Tri = 'poste' | 'classement';

/**
 * Tableau de bord : pour chaque stand, le match en cours et son classement à mesure que les
 * séries arrivent. C'est l'écran d'accueil de la partie Matchs.
 */
export function TableauDeBord() {
  const { competition, chargement: chargementContexte } = useCompetitionActive();
  const stands = useChargement(() => api.contexte.stands(), [competition?.id]);
  const [standId, setStandId] = useState<number | null>(null);

  // Par défaut, le premier stand qui tire ; sinon le premier de la liste.
  useEffect(() => {
    if (standId !== null || !stands.donnees) return;
    const liste = stands.donnees.stands;
    setStandId((liste.find((s) => s.match !== null) ?? liste[0])?.stand.id ?? null);
  }, [stands.donnees, standId]);

  if (chargementContexte || (stands.chargement && !stands.donnees)) return <Chargement />;

  if (!competition) {
    return (
      <Page titre="Tableau de bord">
        <EtatVide message="Aucune compétition active.">
          <Link className="bouton" to="/configuration/competitions">
            Désigner une compétition
          </Link>
        </EtatVide>
      </Page>
    );
  }

  return (
    // Le titre porte le nom de l'écran depuis que la ligne d'onglets a cédé la place à la
    // navigation unique : sans lui, plus rien ne dirait où l'on est. La compétition, elle, reste
    // à l'en-tête de l'application — la répéter ici coûterait une ligne pour rien.
    <Page titre="Tableau de bord">
      <MessageErreur message={stands.erreur} />

      {stands.donnees && stands.donnees.stands.length === 0 && (
        <EtatVide message="Aucun stand enregistré.">
          <Link className="bouton" to="/configuration/stands">
            Créer un stand
          </Link>
        </EtatVide>
      )}

      <div className="segments">
        {stands.donnees?.stands.map((resume) => (
          <button
            key={resume.stand.id}
            type="button"
            className="segment"
            aria-current={resume.stand.id === standId}
            onClick={() => setStandId(resume.stand.id)}
          >
            <span className="titre-segment">{resume.stand.nom}</span>
            <span className="sourdine">
              <EtatStand resume={resume} />
            </span>
          </button>
        ))}
      </div>

      {standId !== null && <PanneauStand standId={standId} onChangement={stands.recharger} />}
    </Page>
  );
}

function EtatStand({ resume }: { resume: ResumeStand }) {
  if (!resume.match) {
    return (
      <>
        <span className="marqueur marqueur--attente">aucun match</span>{' '}
        {resume.prochain ? `prochain : ${formaterMoment(resume.prochain.moment)}` : 'rien de prévu'}
      </>
    );
  }

  return (
    <>
      <span className={`marqueur marqueur--${resume.source === 'epingle' ? 'epingle' : 'actif'}`}>
        {resume.source === 'epingle' ? 'épinglé' : 'en cours'}
      </span>{' '}
      {formaterMoment(resume.match.moment)} · {resume.nbEngagements}/{resume.nbPostes}
    </>
  );
}

function PanneauStand({ standId, onChangement }: { standId: number; onChangement: () => void }) {
  const detail = useChargement(() => api.contexte.stand(standId), [standId]);
  const [tri, setTri] = useState<Tri>('classement');
  const [erreur, setErreur] = useState<string | null>(null);

  // Sondage périodique tant que le stand est affiché.
  useEffect(() => {
    const minuterie = window.setInterval(detail.recharger, PERIODE_MS);
    return () => window.clearInterval(minuterie);
  }, [detail.recharger]);

  if (detail.chargement && !detail.donnees) return <Chargement />;
  if (detail.erreur) return <MessageErreur message={detail.erreur} />;
  if (!detail.donnees) return null;

  const stand = detail.donnees;

  if (!stand.match) {
    return (
      <EtatVide
        message={
          stand.prochain
            ? `Aucun match en cours sur ${stand.stand.nom}. Prochain : ${formaterMoment(stand.prochain.moment)}.`
            : `Aucun match programmé sur ${stand.stand.nom}.`
        }
      >
        {stand.prochain && (
          <button
            type="button"
            onClick={() => void epingler(stand.prochain!.id, true)}
            className="epingle"
          >
            Épingler ce match pour le préparer
          </button>
        )}
      </EtatVide>
    );
  }

  async function epingler(matchId: number, valeur: boolean) {
    setErreur(null);
    try {
      await api.contexte.epingler(matchId, valeur);
      detail.recharger();
      onChangement();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    }
  }

  return (
    <Carte>
      <div className="bloc-tete">
        <h3>
          {formaterMoment(stand.match.moment)} —{' '}
          {stand.match.disciplines.join(', ') || 'match vide'}
        </h3>
        <span className={`marqueur marqueur--${stand.source === 'epingle' ? 'epingle' : 'actif'}`}>
          {stand.source === 'epingle' ? 'épinglé' : 'match actif'}
        </span>
        <span className="droite">
          <button type="button" onClick={() => setTri(tri === 'poste' ? 'classement' : 'poste')}>
            {tri === 'poste' ? 'Par classement' : 'Par poste'}
          </button>
          <button
            type="button"
            className={stand.source === 'epingle' ? 'epingle' : undefined}
            onClick={() => void epingler(stand.match!.id, stand.source !== 'epingle')}
          >
            {stand.source === 'epingle' ? 'Détacher' : 'Épingler'}
          </button>
          <Link className="bouton" to={`/matchs/${stand.match.id}`}>
            Feuille de match
          </Link>
        </span>
      </div>

      <MessageErreur message={erreur} />

      <TableauResultats lignes={stand.lignes} tri={tri} />
    </Carte>
  );
}

/**
 * Classement live d'un match : partagé par le tableau de bord d'un stand et par le score d'un
 * match choisi dans la liste.
 */
export function TableauResultats({
  lignes: brutes,
  tri,
}: {
  lignes: readonly LigneTableauDeBord[];
  tri: Tri;
}) {
  if (brutes.length === 0) {
    return (
      <p className="sourdine">Aucun tireur engagé. Les affecter depuis la feuille de match.</p>
    );
  }

  const lignes =
    tri === 'poste'
      ? [...brutes].sort((a, b) => a.posteNumero - b.posteNumero)
      : [...brutes].sort(
          (a, b) => (a.rang ?? Number.MAX_SAFE_INTEGER) - (b.rang ?? Number.MAX_SAFE_INTEGER),
        );

  const nbSeries = Math.max(0, ...brutes.map((l) => l.nbSeries));
  const phases = phasesAffichees(brutes);

  return (
    <div className="defilant">
      <table className="tableau resultats">
        <thead>
          <tr>
            <th>Rang</th>
            <th>Tireur</th>
            <th className="num colonne-total">Total</th>
            {/* Sous-totaux par phase (§9) : « précision » puis « vitesse », par exemple. */}
            {phases.map((phase) => (
              <th key={phase.ordre} className="num colonne-phase">
                {phase.nom}
              </th>
            ))}
            <th>Avancement</th>
            {Array.from({ length: nbSeries }, (_, i) => (
              <th key={i} className="num">
                S{i + 1}
              </th>
            ))}
            <th className="num">10</th>
            <th className="num">Mouches</th>
            <th>Poste</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((ligne) => (
            <LigneTireur
              key={ligne.engagementId}
              ligne={ligne}
              nbSeries={nbSeries}
              phases={phases}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Colonnes de phase du tableau : l'union des phases présentes, dans l'ordre de tir.
 * Un match peut proposer plusieurs disciplines ; un tireur qui n'a pas une phase la laisse vide.
 */
function phasesAffichees(lignes: readonly LigneTableauDeBord[]): Array<{
  ordre: number;
  nom: string;
}> {
  const parOrdre = new Map<number, string>();
  for (const ligne of lignes) {
    for (const phase of ligne.phases) {
      if (!parOrdre.has(phase.ordre)) parOrdre.set(phase.ordre, phase.nom);
    }
  }
  return [...parOrdre.entries()].sort(([a], [b]) => a - b).map(([ordre, nom]) => ({ ordre, nom }));
}

function LigneTireur({
  ligne,
  nbSeries,
  phases,
}: {
  ligne: LigneTableauDeBord;
  nbSeries: number;
  phases: Array<{ ordre: number; nom: string }>;
}) {
  const enCours = ligne.series.some((s) => s.entame && !s.complete);

  return (
    <tr className={enCours ? 'ligne-cours' : undefined}>
      <td className="rang">{ligne.rang ?? '—'}</td>
      <td>
        {ligne.tireur.nom} {ligne.tireur.prenom}
        <span className="sourdine"> · {ligne.clubNom}</span>
      </td>
      <td className="num colonne-total">{ligne.total}</td>
      {phases.map((colonne) => {
        const phase = ligne.phases.find((p) => p.ordre === colonne.ordre);
        if (!phase || phase.nbSeriesCompletes === 0) {
          return (
            <td key={colonne.ordre} className="num colonne-phase serie-vide">
              ·
            </td>
          );
        }
        return (
          <td
            key={colonne.ordre}
            className={phase.complete ? 'num colonne-phase' : 'num colonne-phase serie-cours'}
            title={`${phase.nbSeriesCompletes} série(s) sur ${phase.nbSeries}`}
          >
            {phase.total}
            {phase.complete ? '' : '…'}
          </td>
        );
      })}
      <td>
        <Avancement series={ligne.series} />
      </td>
      {Array.from({ length: nbSeries }, (_, i) => {
        const serie = ligne.series.find((s) => s.ordre === i + 1);
        if (!serie || !serie.entame) {
          return (
            <td key={i} className="num serie-vide">
              ·
            </td>
          );
        }
        return (
          <td key={i} className={serie.complete ? 'num' : 'num serie-cours'}>
            {serie.total}
            {serie.complete ? '' : '…'}
          </td>
        );
      })}
      <td className="num">{ligne.nbDix}</td>
      <td className="num">{ligne.nbMouches}</td>
      <td className="num">{ligne.posteNumero}</td>
    </tr>
  );
}

/**
 * Un point par série. Un classement provisoire compare des tireurs inégalement avancés :
 * afficher le total sans dire qui en est à la deuxième série serait trompeur.
 */
function Avancement({ series }: { series: DetailStand['lignes'][number]['series'] }) {
  return (
    <span
      className="progression"
      title={`${series.filter((s) => s.complete).length} séries tirées`}
    >
      {series.map((serie) => (
        <i
          key={serie.ordre}
          className={serie.complete ? 'faite' : serie.entame ? 'cours' : undefined}
        />
      ))}
    </span>
  );
}
