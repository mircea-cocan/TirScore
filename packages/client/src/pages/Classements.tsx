import type { Classement } from '@tirscore/shared';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api/client.js';
import { ChampSelection, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useChargement } from '../hooks/useChargement.js';
import { decrireRegle } from './Competitions.js';

/**
 * Consultation des classements. Tout le calcul (N meilleurs, catégories, départage, NC) est fait
 * par le moteur partagé côté serveur : cet écran ne fait qu'afficher.
 */
export function Classements() {
  const [parametres, setParametres] = useSearchParams();
  const competitions = useChargement(() => api.competitions.lister());
  const disciplines = useChargement(() => api.disciplines.lister());

  const competitionId = Number(parametres.get('competition')) || null;
  const disciplineId = Number(parametres.get('discipline')) || null;

  // Premier affichage : on retient la première compétition et la première discipline connues.
  useEffect(() => {
    if (!competitions.donnees || !disciplines.donnees) return;
    if (competitionId && disciplineId) return;
    const premiere = competitions.donnees[0];
    const premiereDiscipline = disciplines.donnees[0];
    if (!premiere || !premiereDiscipline) return;
    setParametres(
      {
        competition: String(competitionId ?? premiere.id),
        discipline: String(disciplineId ?? premiereDiscipline.id),
      },
      { replace: true },
    );
  }, [competitions.donnees, disciplines.donnees, competitionId, disciplineId, setParametres]);

  const classement = useChargement(
    () =>
      competitionId && disciplineId
        ? api.competitions.classement(competitionId, disciplineId)
        : Promise.resolve(null),
    [competitionId, disciplineId],
  );

  if (competitions.chargement && !competitions.donnees) return <Chargement />;

  function choisir(cle: 'competition' | 'discipline', valeur: number) {
    const suivant = new URLSearchParams(parametres);
    suivant.set(cle, String(valeur));
    setParametres(suivant, { replace: true });
  }

  return (
    <Page titre="Classements" description="Par couple compétition × discipline.">
      <Carte>
        <div className="grille-champs">
          <ChampSelection
            libelle="Compétition"
            valeur={competitionId}
            options={(competitions.donnees ?? []).map((c) => ({
              valeur: c.id,
              libelle: `${c.nom} (${c.annee})`,
            }))}
            onChange={(v) => choisir('competition', v)}
          />
          <ChampSelection
            libelle="Discipline"
            valeur={disciplineId}
            options={(disciplines.donnees ?? []).map((d) => ({ valeur: d.id, libelle: d.nom }))}
            onChange={(v) => choisir('discipline', v)}
          />
        </div>
        {classement.donnees && (
          <p className="secondaire">{decrireRegle(classement.donnees.config)}</p>
        )}
        <MessageErreur message={classement.erreur} />
      </Carte>

      {classement.donnees?.classements.length === 0 && (
        <EtatVide message="Aucun résultat pour cette compétition et cette discipline." />
      )}

      {classement.donnees?.classements.map((categorie) => (
        <TableClassement key={categorie.categorie} classement={categorie} />
      ))}
    </Page>
  );
}

function TableClassement({ classement }: { classement: Classement }) {
  const [detaille, setDetaille] = useState(false);

  return (
    <Carte>
      <div className="entete-serie">
        <h3>{classement.categorie}</h3>
        <button type="button" onClick={() => setDetaille((d) => !d)}>
          {detaille ? 'Masquer le détail' : 'Voir le détail'}
        </button>
      </div>

      <table className="tableau">
        <thead>
          <tr>
            <th>Rang</th>
            <th>Tireur</th>
            <th>Club</th>
            <th>Matchs</th>
            <th>Score</th>
            {detaille && <th>Résultats retenus</th>}
            {detaille && <th>Mouches / 10</th>}
          </tr>
        </thead>
        <tbody>
          {classement.lignes.map((ligne) => (
            <tr key={ligne.tireurId} className={ligne.nonClasse ? 'non-classe' : undefined}>
              <td>{ligne.nonClasse ? 'NC' : ligne.rang}</td>
              <td>
                {ligne.nom} {ligne.prenom}
              </td>
              <td>{ligne.clubNom}</td>
              <td>{ligne.nbParticipations}</td>
              <td>{ligne.score ?? '—'}</td>
              {detaille && <td>{ligne.resultatsRetenus.map((r) => r.total).join(' · ') || '—'}</td>}
              {detaille && (
                <td>
                  {ligne.departConfig
                    ? `${ligne.departConfig.nbMouches} / ${ligne.departConfig.nbDix}`
                    : '—'}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </Carte>
  );
}
