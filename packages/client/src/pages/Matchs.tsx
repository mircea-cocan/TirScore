import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type MatchListe } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import {
  BarreActions,
  ChampSelection,
  ChampSelectionMultiple,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

/**
 * Matchs : un moment de tir, sur un stand, rattaché à une compétition.
 * Un match propose librement une ou plusieurs disciplines ; sa capacité est le nombre de postes
 * de son stand (un match = une vague).
 */
export function Matchs() {
  const { competition } = useCompetitionActive();
  // La liste suit la compétition active : c'est ce qui donne son sens au contexte global.
  const matchs = useChargement(() => api.matchs.lister(competition?.id), [competition?.id]);
  const competitions = useChargement(() => api.competitions.lister());
  const stands = useChargement(() => api.stands.lister());
  const disciplines = useChargement(() => api.disciplines.lister());
  const [creation, setCreation] = useState(false);

  if (matchs.chargement && !matchs.donnees) return <Chargement />;

  const pret =
    (competitions.donnees?.length ?? 0) > 0 &&
    (stands.donnees?.length ?? 0) > 0 &&
    (disciplines.donnees?.length ?? 0) > 0;

  return (
    // Le titre nomme l'écran depuis que la ligne d'onglets a cédé la place à la navigation unique.
    // La compétition active, elle, reste portée par l'en-tête de l'application.
    <Page
      titre="Tous les matchs"
      action={
        <button
          type="button"
          className="principal"
          onClick={() => setCreation(true)}
          disabled={!pret}
        >
          Nouveau match
        </button>
      }
    >
      <MessageErreur message={matchs.erreur} />

      {!pret && (
        <EtatVide message="Un match a besoin d’une compétition, d’un stand et d’au moins une discipline." />
      )}

      {creation && pret && (
        <FormulaireMatch
          competitions={competitions.donnees ?? []}
          stands={stands.donnees ?? []}
          disciplines={(disciplines.donnees ?? []).map((d) => ({ id: d.id, nom: d.nom }))}
          onTermine={() => {
            setCreation(false);
            matchs.recharger();
          }}
          onAnnule={() => setCreation(false)}
        />
      )}

      {matchs.donnees?.length === 0 ? (
        <EtatVide message="Aucun match programmé." />
      ) : (
        <Carte>
          <table className="tableau">
            <thead>
              <tr>
                <th>Moment</th>
                <th>Compétition</th>
                <th>Stand</th>
                <th className="colonne-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {/* Les plus récents d'abord. L'API rend l'ordre chronologique, dont le classement
                  général a besoin : on inverse ici seulement. `moment` est un horodatage local,
                  qui se compare en texte. */}
              {[...(matchs.donnees ?? [])]
                .sort((a, b) => b.moment.localeCompare(a.moment))
                .map((match) => (
                  <tr key={match.id}>
                    <td>
                      {formaterMoment(match.moment)}
                      {match.libelleCreneau && (
                        <span className="secondaire"> · {match.libelleCreneau}</span>
                      )}
                    </td>
                    <td>{match.competitionNom}</td>
                    <td>{match.standNom}</td>
                    <td className="colonne-actions">
                      <Link className="bouton" to={`/matchs/${match.id}`}>
                        Ouvrir
                      </Link>
                      <Link className="bouton" to={`/matchs/${match.id}/score`}>
                        Score
                      </Link>
                      <BoutonSuppression
                        libelle={`le match du ${formaterMoment(match.moment)}`}
                        chargerImpact={() => api.matchs.impact(match.id)}
                        supprimer={() => api.matchs.supprimer(match.id)}
                        onSupprime={matchs.recharger}
                      />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Carte>
      )}
    </Page>
  );
}

export function formaterMoment(moment: string): string {
  const date = new Date(moment);
  if (Number.isNaN(date.getTime())) return moment;
  return date.toLocaleString('fr-FR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function FormulaireMatch({
  match,
  disciplinesActuelles,
  competitions,
  stands,
  disciplines,
  onTermine,
  onAnnule,
}: {
  match?: MatchListe | null;
  disciplinesActuelles?: number[];
  competitions: Array<{ id: number; nom: string }>;
  stands: Array<{ id: number; nom: string; distance: number }>;
  disciplines: Array<{ id: number; nom: string }>;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [competitionId, setCompetitionId] = useState(
    match?.competitionId ?? competitions[0]?.id ?? 0,
  );
  const [standId, setStandId] = useState(match?.standId ?? stands[0]?.id ?? 0);
  const [moment, setMoment] = useState(match?.moment ?? '');
  const [libelleCreneau, setLibelleCreneau] = useState(match?.libelleCreneau ?? '');
  const [selection, setSelection] = useState<number[]>(disciplinesActuelles ?? []);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const retire = (disciplinesActuelles ?? []).filter((id) => !selection.includes(id));

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (selection.length === 0) {
      setErreur('Un match propose au moins une discipline.');
      return;
    }
    setEnCours(true);
    setErreur(null);
    try {
      const payload = {
        competitionId,
        standId,
        moment,
        libelleCreneau: libelleCreneau.trim() === '' ? null : libelleCreneau,
        disciplinesIds: selection,
      };
      if (match) await api.matchs.modifier(match.id, payload);
      else await api.matchs.creer(payload);
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Carte titre={match ? 'Modifier le match' : 'Nouveau match'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampSelection
            libelle="Compétition"
            valeur={competitionId}
            options={competitions.map((c) => ({ valeur: c.id, libelle: c.nom }))}
            onChange={setCompetitionId}
          />
          <ChampSelection
            libelle="Stand"
            valeur={standId}
            options={stands.map((s) => ({
              valeur: s.id,
              libelle: `${s.nom} (${s.distance} m)`,
            }))}
            onChange={setStandId}
            aide="La capacité du match est le nombre de postes de ce stand"
          />
          <ChampTexte
            libelle="Moment"
            type="datetime-local"
            valeur={moment}
            onChange={setMoment}
            requis
          />
          <ChampTexte
            libelle="Créneau"
            valeur={libelleCreneau}
            onChange={setLibelleCreneau}
            aide="Ex. Matin, Relais 2 — facultatif"
          />
        </div>

        <ChampSelectionMultiple
          libelle="Disciplines proposées"
          valeurs={selection}
          options={disciplines.map((d) => ({ valeur: d.id, libelle: d.nom }))}
          onChange={setSelection}
          aide="Un tireur engagé n’en tire qu’une seule"
        />

        {retire.length > 0 && (
          <p className="avertissement">
            Retirer une discipline supprimera les engagements qui la tiraient sur ce match, avec
            leurs coups.
          </p>
        )}

        <MessageErreur message={erreur} />
        <BarreActions>
          <button type="submit" className="principal" disabled={enCours}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          <button type="button" onClick={onAnnule}>
            Annuler
          </button>
        </BarreActions>
      </form>
    </Carte>
  );
}
