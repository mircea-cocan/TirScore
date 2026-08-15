import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router';
import { api, type Sante } from './api/client.js';
import { MenuPrincipal } from './composants/MenuPrincipal.js';
import { SousMenu } from './composants/SousMenu.js';
import { useCompetitionActive } from './contexte/CompetitionActive.js';
import { useMode } from './contexte/Mode.js';
import { Autonome } from './pages/Autonome.js';
import { ClassementGeneral } from './pages/ClassementGeneral.js';
import { Clubs } from './pages/Clubs.js';
import { Competitions } from './pages/Competitions.js';
import { Disciplines } from './pages/Disciplines.js';
import { MatchDetailPage } from './pages/MatchDetail.js';
import { Matchs } from './pages/Matchs.js';
import { Saisie } from './pages/Saisie.js';
import { Stands } from './pages/Stands.js';
import { TableauDeBord } from './pages/TableauDeBord.js';
import { Tireurs } from './pages/Tireurs.js';
import { TypesSerie } from './pages/TypesSerie.js';

/**
 * Coquille de l'application — trois parties, dans l'ordre d'usage.
 *
 * On ouvre TirScore pour suivre un match, parfois pour saisir, rarement pour régler. La
 * compétition active, réglée pour tout le club, donne son contexte aux deux premières.
 */

const PARTIES = [
  { chemin: '/matchs', libelle: 'Matchs' },
  { chemin: '/saisie', libelle: 'Saisie' },
  { chemin: '/configuration', libelle: 'Configuration' },
];

const SOUS_MENU_MATCHS = [
  { chemin: '/matchs', libelle: 'Tableau de bord', exact: true },
  { chemin: '/matchs/tous', libelle: 'Tous les matchs' },
  { chemin: '/matchs/classement', libelle: 'Classement général' },
];

const SOUS_MENU_CONFIGURATION = [
  { chemin: '/configuration/competitions', libelle: 'Compétitions' },
  { chemin: '/configuration/disciplines', libelle: 'Disciplines' },
  { chemin: '/configuration/types-serie', libelle: 'Types de série' },
  { chemin: '/configuration/stands', libelle: 'Stands & postes' },
  { chemin: '/configuration/clubs', libelle: 'Clubs' },
  { chemin: '/configuration/tireurs', libelle: 'Tireurs' },
  { chemin: '/configuration/autonome', libelle: 'Appareil autonome' },
];

export function App() {
  const [sante, setSante] = useState<Sante | null>(null);
  const [horsLigne, setHorsLigne] = useState(!navigator.onLine);
  const { competition } = useCompetitionActive();
  const { mode } = useMode();
  const autonome = mode === 'autonome';

  useEffect(() => {
    // En mode autonome, la sonde n'a pas de sens : le moteur est dans l'appareil, il répondrait
    // toujours « en ligne » et brouillerait la seule information qui compte, le mode lui-même.
    if (autonome) return;

    const sonder = () =>
      api
        .sante()
        .then(setSante)
        .catch(() => setSante(null));
    sonder();
    // Rafraîchissement périodique : le WebSocket reste l'étape 7 du découpage (§10).
    const minuterie = window.setInterval(sonder, 30_000);

    const majReseau = () => setHorsLigne(!navigator.onLine);
    window.addEventListener('online', majReseau);
    window.addEventListener('offline', majReseau);
    return () => {
      window.clearInterval(minuterie);
      window.removeEventListener('online', majReseau);
      window.removeEventListener('offline', majReseau);
    };
  }, [autonome]);

  return (
    <div className={`application${autonome ? ' autonome' : ''}`}>
      <header className="entete">
        {/* Le nom de l'application ne se lit jamais en usage — on sait ce qu'on a ouvert. Il reste
            hors de vue plutôt que supprimé : les écrans titrent en `h2`, et un document qui
            commence au niveau 2 se parcourt mal au lecteur d'écran. */}
        <h1 className="titre-cache">TirScore</h1>

        <MenuPrincipal entrees={PARTIES} />

        {/* Visible partout, modifiable seulement en Configuration : basculer déplace l'écran de
            salle et tous les téléphones de saisie. */}
        <NavLink to="/configuration/competitions" className="contexte-actif">
          <span className="libelle">
            {autonome ? 'Compétition active · cet appareil' : 'Compétition active · tout le club'}
          </span>
          <span className="valeur">{competition?.nom ?? 'aucune — à désigner'}</span>
        </NavLink>

        {/* Le mode prime sur l'état réseau : confondre les deux ferait croire à l'opérateur qu'il
            écrit dans la base du club. */}
        {autonome ? (
          <NavLink to="/configuration/autonome" className="etat autonome-actif">
            autonome · cet appareil
          </NavLink>
        ) : (
          <span className={`etat ${horsLigne ? 'hors-ligne' : sante ? 'ok' : 'erreur'}`}>
            {horsLigne ? 'hors ligne' : sante ? 'en ligne' : 'serveur injoignable'}
          </span>
        )}
      </header>

      <main className="contenu">
        <Routes>
          <Route path="/" element={<Navigate to="/matchs" replace />} />

          <Route path="/matchs" element={<SousMenu liens={SOUS_MENU_MATCHS} />}>
            <Route index element={<TableauDeBord />} />
            <Route path="tous" element={<Matchs />} />
            <Route path="classement" element={<ClassementGeneral />} />
            <Route path=":id" element={<MatchDetailPage />} />
          </Route>

          <Route path="/saisie" element={<Saisie />} />

          <Route path="/configuration" element={<SousMenu liens={SOUS_MENU_CONFIGURATION} />}>
            <Route index element={<Navigate to="competitions" replace />} />
            <Route path="competitions" element={<Competitions />} />
            <Route path="disciplines" element={<Disciplines />} />
            <Route path="types-serie" element={<TypesSerie />} />
            <Route path="stands" element={<Stands />} />
            <Route path="clubs" element={<Clubs />} />
            <Route path="tireurs" element={<Tireurs />} />
            <Route path="autonome" element={<Autonome />} />
          </Route>

          <Route path="*" element={<p className="carte">Page inconnue.</p>} />
        </Routes>
      </main>
    </div>
  );
}
