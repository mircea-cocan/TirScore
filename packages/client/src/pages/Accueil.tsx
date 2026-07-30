import { Link } from 'react-router';
import { api } from '../api/client.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { MessageErreur } from '../composants/Formulaire.js';
import { useChargement } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';

/** Tableau de bord : état du référentiel et prochains matchs. */
export function Accueil() {
  const { donnees, chargement, erreur } = useChargement(async () => {
    const [matchs, tireurs, stands, disciplines, competitions, typesSerie] = await Promise.all([
      api.matchs.lister(),
      api.tireurs.lister(),
      api.stands.lister(),
      api.disciplines.lister(),
      api.competitions.lister(),
      api.typesSerie.lister(),
    ]);
    return { matchs, tireurs, stands, disciplines, competitions, typesSerie };
  });

  if (chargement && !donnees) return <Chargement />;

  if (erreur) {
    return (
      <Page titre="Accueil">
        <Carte titre="Référentiel indisponible">
          <MessageErreur message={erreur} />
          <p>
            Le serveur est-il démarré ? <code>npm run dev:server</code>
          </p>
        </Carte>
      </Page>
    );
  }
  if (!donnees) return null;

  const compteurs = [
    { libelle: 'Tireurs', valeur: donnees.tireurs.length, lien: '/tireurs' },
    { libelle: 'Stands', valeur: donnees.stands.length, lien: '/stands' },
    { libelle: 'Types de série', valeur: donnees.typesSerie.length, lien: '/types-serie' },
    { libelle: 'Disciplines', valeur: donnees.disciplines.length, lien: '/disciplines' },
    { libelle: 'Compétitions', valeur: donnees.competitions.length, lien: '/competitions' },
    { libelle: 'Matchs', valeur: donnees.matchs.length, lien: '/matchs' },
  ];

  const aVenir = [...donnees.matchs].sort((a, b) => b.moment.localeCompare(a.moment)).slice(0, 5);

  return (
    <Page titre="Accueil" description="Vue d’ensemble du club et des matchs.">
      <Carte titre="Référentiel">
        <div className="compteurs">
          {compteurs.map(({ libelle, valeur, lien }) => (
            <Link key={libelle} to={lien} className="compteur">
              <span className="libelle">{libelle}</span>
              <span className="valeur">{valeur}</span>
            </Link>
          ))}
        </div>
      </Carte>

      <Carte titre="Derniers matchs">
        {aVenir.length === 0 ? (
          <EtatVide message="Aucun match programmé.">
            <Link className="bouton" to="/matchs">
              Créer un match
            </Link>
          </EtatVide>
        ) : (
          <ul className="liste">
            {aVenir.map((match) => (
              <li key={match.id}>
                <Link to={`/matchs/${match.id}`}>
                  <strong>{formaterMoment(match.moment)}</strong>
                </Link>
                <span className="secondaire">
                  {' '}
                  — {match.competitionNom} · {match.standNom}
                  {match.libelleCreneau ? ` · ${match.libelleCreneau}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Carte>
    </Page>
  );
}
