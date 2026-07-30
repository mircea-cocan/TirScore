import { useEffect, useState } from 'react';
import { api, type MatchListe } from '../api/client.js';

/**
 * Vue d'ensemble du référentiel et des matchs : de quoi vérifier que la chaîne complète
 * (base → API → client) fonctionne, et point de départ des écrans d'administration (§10, étape 1).
 */
export function Accueil() {
  const [matchs, setMatchs] = useState<MatchListe[]>([]);
  const [compteurs, setCompteurs] = useState<Record<string, number>>({});
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.matchs(), api.tireurs(), api.stands(), api.disciplines(), api.competitions()])
      .then(([lesMatchs, tireurs, stands, disciplines, competitions]) => {
        setMatchs(lesMatchs);
        setCompteurs({
          Tireurs: tireurs.length,
          Stands: stands.length,
          Disciplines: disciplines.length,
          Compétitions: competitions.length,
          Matchs: lesMatchs.length,
        });
        setErreur(null);
      })
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, []);

  if (erreur) {
    return (
      <section className="carte">
        <h2>Référentiel indisponible</h2>
        <p className="message-erreur">{erreur}</p>
        <p>
          Le serveur est-il démarré ? <code>npm run dev:server</code>
        </p>
      </section>
    );
  }

  return (
    <>
      <section className="carte">
        <h2>Référentiel</h2>
        <dl className="compteurs">
          {Object.entries(compteurs).map(([libelle, valeur]) => (
            <div key={libelle} className="compteur">
              <dt>{libelle}</dt>
              <dd>{valeur}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="carte">
        <h2>Matchs</h2>
        {matchs.length === 0 ? (
          <p>
            Aucun match. Insérer le jeu de démonstration : <code>npm run db:seed</code>
          </p>
        ) : (
          <ul className="liste">
            {matchs.map((match) => (
              <li key={match.id}>
                <strong>{formaterMoment(match.moment)}</strong> — {match.competitionNom}
                <span className="secondaire">
                  {' '}
                  · {match.standNom}
                  {match.libelleCreneau ? ` · ${match.libelleCreneau}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function formaterMoment(moment: string): string {
  const date = new Date(moment);
  if (Number.isNaN(date.getTime())) return moment;
  return date.toLocaleString('fr-FR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
