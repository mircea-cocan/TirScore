import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router';
import { api, type Sante } from './api/client.js';
import { Navigation } from './composants/Navigation.js';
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
import { ScoreMatch } from './pages/ScoreMatch.js';
import { TableauDeBord } from './pages/TableauDeBord.js';
import { Tireurs } from './pages/Tireurs.js';
import { TypesSerie } from './pages/TypesSerie.js';

/**
 * Coquille de l'application — trois parties. La compétition active, réglée pour tout le club, donne
 * son contexte aux deux premières.
 */

/**
 * Source unique de la navigation : les parties et, sous chacune, ses écrans.
 *
 * La saisie vient en tête : c'est le geste le plus fréquent, et la raison d'être du téléphone au pas
 * de tir. Le réglage ferme la marche, on y va rarement.
 */
const NAVIGATION = [
  { chemin: '/saisie', libelle: 'Saisie', entrees: [] },
  {
    chemin: '/matchs',
    libelle: 'Matchs',
    entrees: [
      { chemin: '/matchs', libelle: 'Tableau de bord', exact: true },
      { chemin: '/matchs/tous', libelle: 'Tous les matchs' },
      { chemin: '/matchs/classement', libelle: 'Classement général' },
    ],
  },
  {
    chemin: '/configuration',
    libelle: 'Configuration',
    entrees: [
      { chemin: '/configuration/competitions', libelle: 'Compétitions' },
      { chemin: '/configuration/disciplines', libelle: 'Disciplines' },
      { chemin: '/configuration/types-serie', libelle: 'Types de série' },
      { chemin: '/configuration/stands', libelle: 'Stands & postes' },
      { chemin: '/configuration/clubs', libelle: 'Clubs' },
      { chemin: '/configuration/tireurs', libelle: 'Tireurs' },
      { chemin: '/configuration/autonome', libelle: 'Appareil autonome' },
    ],
  },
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
      {/* Le nom de l'application ne se lit jamais en usage — on sait ce qu'on a ouvert. Il reste
          hors de vue plutôt que supprimé : les écrans titrent en `h2`, et un document qui commence
          au niveau 2 se parcourt mal au lecteur d'écran. */}
      <h1 className="titre-cache">TirScore</h1>

      {/* Hors de l'en-tête, et non dedans : c'est ce qui lui permet de devenir une colonne à part
          entière sur grand écran. En dessous du seuil, la grille la remet sur la ligne de
          l'en-tête, où le ☰ a toujours été. */}
      <Navigation sections={NAVIGATION} />

      <header className="entete">
        {/* Visible partout, modifiable seulement en Configuration : basculer déplace l'écran de
            salle et tous les téléphones de saisie. */}
        <NavLink to="/configuration/competitions" className="contexte-actif">
          <span className="libelle">
            {/* « Compétition active » est redondant avec le nom juste en dessous, et coûte une
                ligne entière au téléphone : il s'escamote au plus étroit. La portée, elle, reste
                — c'est un des trois signaux qui distinguent le mode autonome du serveur du club. */}
            <span className="libelle-long">Compétition active · </span>
            {autonome ? 'cet appareil' : 'tout le club'}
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
          {/* La racine ne suit pas la saisie en tête du menu, et c'est voulu : c'est le tableau de
              bord qu'on projette sur l'écran de salle et qu'ouvre un poste d'administration. Le
              téléphone du pas de tir, lui, atteint la saisie d'un geste depuis le menu. */}
          <Route path="/" element={<Navigate to="/matchs" replace />} />

          {/* Sans `element` : la navigation ayant quitté le contenu, la route de tête n'a plus rien
              à rendre autour de ses enfants. */}
          <Route path="/matchs">
            <Route index element={<TableauDeBord />} />
            <Route path="tous" element={<Matchs />} />
            <Route path="classement" element={<ClassementGeneral />} />
            <Route path=":id" element={<MatchDetailPage />} />
            <Route path=":id/score" element={<ScoreMatch />} />
          </Route>

          <Route path="/saisie" element={<Saisie />} />

          <Route path="/configuration">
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
