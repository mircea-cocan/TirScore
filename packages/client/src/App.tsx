import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { api, type Sante } from './api/client.js';
import { Accueil } from './pages/Accueil.js';
import { Classements } from './pages/Classements.js';
import { Clubs } from './pages/Clubs.js';
import { Disciplines } from './pages/Disciplines.js';
import { Competitions } from './pages/Competitions.js';
import { MatchDetailPage } from './pages/MatchDetail.js';
import { Matchs } from './pages/Matchs.js';
import { Saisie } from './pages/Saisie.js';
import { Stands } from './pages/Stands.js';
import { Tireurs } from './pages/Tireurs.js';
import { TypesSerie } from './pages/TypesSerie.js';

/**
 * Coquille de l'application. Deux usages dans un même client (§2) :
 * l'administration au navigateur, la saisie au pouce sur smartphone.
 */

const NAVIGATION = [
  { chemin: '/', libelle: 'Accueil', exact: true },
  { chemin: '/competitions', libelle: 'Compétitions' },
  { chemin: '/matchs', libelle: 'Matchs' },
  { chemin: '/saisie', libelle: 'Saisie' },
  { chemin: '/classements', libelle: 'Classements' },
];

const REFERENTIEL = [
  { chemin: '/tireurs', libelle: 'Tireurs' },
  { chemin: '/clubs', libelle: 'Clubs' },
  { chemin: '/stands', libelle: 'Stands' },
  { chemin: '/disciplines', libelle: 'Disciplines' },
  { chemin: '/types-serie', libelle: 'Types de série' },
];

export function App() {
  const [sante, setSante] = useState<Sante | null>(null);
  const [horsLigne, setHorsLigne] = useState(!navigator.onLine);

  useEffect(() => {
    const sonder = () =>
      api
        .sante()
        .then(setSante)
        .catch(() => setSante(null));
    sonder();
    // Rafraîchissement périodique : le WebSocket n'arrivera que si le besoin se confirme (§3).
    const minuterie = window.setInterval(sonder, 30_000);

    const majReseau = () => setHorsLigne(!navigator.onLine);
    window.addEventListener('online', majReseau);
    window.addEventListener('offline', majReseau);
    return () => {
      window.clearInterval(minuterie);
      window.removeEventListener('online', majReseau);
      window.removeEventListener('offline', majReseau);
    };
  }, []);

  return (
    <div className="application">
      <header className="entete">
        <h1>TirScore</h1>
        <span className={`etat ${horsLigne ? 'hors-ligne' : sante ? 'ok' : 'erreur'}`}>
          {horsLigne ? 'hors ligne' : sante ? 'serveur joignable' : 'serveur injoignable'}
        </span>
      </header>

      <nav className="onglets">
        {NAVIGATION.map(({ chemin, libelle, exact }) => (
          <NavLink
            key={chemin}
            to={chemin}
            end={exact}
            className={({ isActive }) => (isActive ? 'onglet actif' : 'onglet')}
          >
            {libelle}
          </NavLink>
        ))}
      </nav>

      <nav className="onglets secondaires">
        {REFERENTIEL.map(({ chemin, libelle }) => (
          <NavLink
            key={chemin}
            to={chemin}
            className={({ isActive }) => (isActive ? 'onglet actif' : 'onglet')}
          >
            {libelle}
          </NavLink>
        ))}
      </nav>

      <main className="contenu">
        <Routes>
          <Route path="/" element={<Accueil />} />
          <Route path="/clubs" element={<Clubs />} />
          <Route path="/tireurs" element={<Tireurs />} />
          <Route path="/stands" element={<Stands />} />
          <Route path="/types-serie" element={<TypesSerie />} />
          <Route path="/disciplines" element={<Disciplines />} />
          <Route path="/competitions" element={<Competitions />} />
          <Route path="/matchs" element={<Matchs />} />
          <Route path="/matchs/:id" element={<MatchDetailPage />} />
          <Route path="/saisie" element={<Saisie />} />
          <Route path="/classements" element={<Classements />} />
          <Route path="*" element={<p className="carte">Page inconnue.</p>} />
        </Routes>
      </main>
    </div>
  );
}
