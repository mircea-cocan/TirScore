import type { Classement } from '@tirscore/shared';
import { useEffect, useState } from 'react';
import { api, type ReponseClassement } from '../api/client.js';

/**
 * Consultation des classements — squelette de l'étape 5 du développement (§10).
 * Tout le calcul (N meilleurs, catégories, départage, NC) est fait par le serveur.
 */
export function Classements() {
  const [competitions, setCompetitions] = useState<Array<{ id: number; nom: string }>>([]);
  const [disciplines, setDisciplines] = useState<Array<{ id: number; nom: string }>>([]);
  const [competitionId, setCompetitionId] = useState<number | null>(null);
  const [disciplineId, setDisciplineId] = useState<number | null>(null);
  const [reponse, setReponse] = useState<ReponseClassement | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.competitions(), api.disciplines()])
      .then(([lesCompetitions, lesDisciplines]) => {
        setCompetitions(lesCompetitions);
        setDisciplines(lesDisciplines.map((d) => ({ id: d.id, nom: d.nom })));
        setCompetitionId(lesCompetitions[0]?.id ?? null);
        setDisciplineId(lesDisciplines[0]?.id ?? null);
      })
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    if (competitionId === null || disciplineId === null) return;
    api
      .classement(competitionId, disciplineId)
      .then((r) => {
        setReponse(r);
        setErreur(null);
      })
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, [competitionId, disciplineId]);

  return (
    <>
      <section className="carte">
        <h2>Classement</h2>
        <div className="filtres">
          <label className="champ">
            Compétition
            <select
              value={competitionId ?? ''}
              onChange={(e) => setCompetitionId(Number(e.target.value))}
            >
              {competitions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nom}
                </option>
              ))}
            </select>
          </label>

          <label className="champ">
            Discipline
            <select
              value={disciplineId ?? ''}
              onChange={(e) => setDisciplineId(Number(e.target.value))}
            >
              {disciplines.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nom}
                </option>
              ))}
            </select>
          </label>
        </div>

        {reponse && (
          <p className="secondaire">
            {reponse.config.agregation.n} match(s) retenu(s) · {reponse.config.agregation.operation}
            {reponse.config.axes.length > 0 ? ` · par ${reponse.config.axes.join(' × ')}` : ''}
          </p>
        )}
        {erreur && <p className="message-erreur">{erreur}</p>}
      </section>

      {reponse?.classements.map((classement) => (
        <TableClassement key={classement.categorie} classement={classement} />
      ))}
    </>
  );
}

function TableClassement({ classement }: { classement: Classement }) {
  return (
    <section className="carte">
      <h3>{classement.categorie}</h3>
      <table className="tableau">
        <thead>
          <tr>
            <th>Rang</th>
            <th>Tireur</th>
            <th>Club</th>
            <th>Matchs</th>
            <th>Score</th>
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
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
