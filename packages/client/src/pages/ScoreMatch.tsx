import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client.js';
import { MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, Page } from '../composants/Page.js';
import { useChargement } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';
import { TableauResultats, type Tri } from './TableauDeBord.js';

/** Même cadence que le tableau de bord : le match choisi peut être en train de se tirer. */
const PERIODE_MS = 5_000;

/**
 * Score d'un match choisi dans la liste : le tableau de bord d'un stand, mais pour un match
 * désigné plutôt que déduit. Un match passé se relit sans l'épingler ni changer de compétition.
 */
export function ScoreMatch() {
  const matchId = Number(useParams().id);
  const tableau = useChargement(() => api.matchs.tableauDeBord(matchId), [matchId]);
  const [tri, setTri] = useState<Tri>('classement');

  useEffect(() => {
    const minuterie = window.setInterval(tableau.recharger, PERIODE_MS);
    return () => window.clearInterval(minuterie);
  }, [tableau.recharger]);

  if (tableau.chargement && !tableau.donnees) return <Chargement />;

  const donnees = tableau.donnees;

  return (
    <Page titre="Score du match">
      <MessageErreur message={tableau.erreur} />

      {donnees && (
        <Carte>
          <div className="bloc-tete">
            <h3>
              {formaterMoment(donnees.match.moment)} —{' '}
              {donnees.match.disciplines.join(', ') || 'match vide'}
            </h3>
            <span className="sourdine">
              {donnees.match.standNom} · {donnees.match.competitionNom}
            </span>
            <span className="droite">
              <button
                type="button"
                onClick={() => setTri(tri === 'poste' ? 'classement' : 'poste')}
              >
                {tri === 'poste' ? 'Par classement' : 'Par poste'}
              </button>
              <Link className="bouton" to={`/matchs/${donnees.match.id}`}>
                Feuille de match
              </Link>
              <Link className="bouton" to="/matchs/tous">
                Tous les matchs
              </Link>
            </span>
          </div>

          <TableauResultats lignes={donnees.lignes} tri={tri} />
        </Carte>
      )}
    </Page>
  );
}
