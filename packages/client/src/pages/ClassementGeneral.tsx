import { horodatageLocal, type Classement } from '@tirscore/shared';
import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api/client.js';
import { ChampSelection, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { useChargement } from '../hooks/useChargement.js';
import { decrireRegle } from './Competitions.js';

/**
 * Classement général de la compétition active, indépendant des matchs en cours.
 *
 * Celui du tableau de bord porte sur un match qui se tire ; celui-ci porte sur la saison et ne
 * bouge qu'entre deux matchs. Les mélanger ferait croire à un classement live qui n'en est pas un.
 */
export function ClassementGeneral() {
  const { competition, chargement: chargementContexte } = useCompetitionActive();
  const [parametres, setParametres] = useSearchParams();
  const disciplines = useChargement(() => api.disciplines.lister());

  const disciplineId = Number(parametres.get('discipline')) || null;

  useEffect(() => {
    if (disciplineId !== null || !disciplines.donnees?.length) return;
    setParametres({ discipline: String(disciplines.donnees[0]!.id) }, { replace: true });
  }, [disciplines.donnees, disciplineId, setParametres]);

  const classement = useChargement(
    () =>
      competition && disciplineId
        ? api.competitions.classement(competition.id, disciplineId)
        : Promise.resolve(null),
    [competition?.id, disciplineId],
  );

  const matchs = useChargement(
    () => (competition ? api.matchs.lister(competition.id) : Promise.resolve([])),
    [competition?.id],
  );

  if (chargementContexte) return <Chargement />;

  if (!competition) {
    return (
      <Page titre="Classement général">
        <EtatVide message="Aucune compétition active.">
          <Link className="bouton" to="/configuration/competitions">
            Désigner une compétition
          </Link>
        </EtatVide>
      </Page>
    );
  }

  // `moment` est un horodatage local `YYYY-MM-DDTHH:mm` : le comparer à un ISO UTC donnerait un
  // résultat faux. On repasse par le même format, où la comparaison de texte est chronologique.
  const instant = horodatageLocal(new Date());
  const tires = (matchs.donnees ?? []).filter((m) => m.moment <= instant).length;

  return (
    // Le titre nomme l'écran depuis que la ligne d'onglets a cédé la place à la navigation unique.
    // La compétition active, elle, reste portée par l'en-tête de l'application.
    <Page titre="Classement général">
      <Carte>
        <ChampSelection
          libelle="Discipline"
          valeur={disciplineId}
          options={(disciplines.donnees ?? []).map((d) => ({ valeur: d.id, libelle: d.nom }))}
          onChange={(v) => setParametres({ discipline: String(v) }, { replace: true })}
        />
        {classement.donnees && (
          <p className="secondaire">{decrireRegle(classement.donnees.config)}</p>
        )}
        {/* Un classement de mi-saison ne se lit pas comme un classement final. */}
        <p className="secondaire">
          {tires} match{tires > 1 ? 's' : ''} tiré{tires > 1 ? 's' : ''} sur{' '}
          {matchs.donnees?.length ?? 0} programmé{(matchs.donnees?.length ?? 0) > 1 ? 's' : ''}
        </p>
        <MessageErreur message={classement.erreur} />
      </Carte>

      {classement.donnees?.classements.length === 0 && (
        <EtatVide message="Aucun résultat pour cette discipline." />
      )}

      {classement.donnees?.classements.map((categorie) => (
        <TableCategorie key={categorie.categorie} classement={categorie} />
      ))}
    </Page>
  );
}

function TableCategorie({ classement }: { classement: Classement }) {
  return (
    <Carte titre={classement.categorie}>
      <div className="defilant">
        <table className="tableau resultats">
          <thead>
            <tr>
              <th>Rang</th>
              <th>Tireur</th>
              <th>Club</th>
              <th className="num">Matchs</th>
              <th className="num">Retenus</th>
              <th className="num">Score</th>
            </tr>
          </thead>
          <tbody>
            {classement.lignes.map((ligne) => (
              <tr key={ligne.tireurId} className={ligne.nonClasse ? 'non-classe' : undefined}>
                <td className="rang">{ligne.nonClasse ? 'NC' : ligne.rang}</td>
                <td>
                  {ligne.nom} {ligne.prenom}
                </td>
                <td className="sourdine">{ligne.clubNom}</td>
                <td className="num">{ligne.nbParticipations}</td>
                {/* Sans le détail des matchs retenus, un tireur ne peut pas vérifier sa moyenne. */}
                <td className="num sourdine">
                  {ligne.resultatsRetenus.map((r) => r.total).join(' · ') || '—'}
                </td>
                <td className="num total">{ligne.score ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Carte>
  );
}
