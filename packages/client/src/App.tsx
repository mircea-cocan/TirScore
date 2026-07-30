import { useEffect, useState } from 'react';
import { api, type Sante } from './api/client.js';
import { Accueil } from './pages/Accueil.js';
import { Classements } from './pages/Classements.js';
import { Saisie } from './pages/Saisie.js';

/**
 * Coquille de l'application. Deux usages dans un même client (§2) :
 * l'administration/consultation au navigateur, la saisie au pouce sur smartphone.
 *
 * Navigation volontairement minimale (pas de routeur) : le découpage définitif des écrans viendra
 * avec les étapes 3 à 5 du développement (§10).
 */

type Vue = 'accueil' | 'saisie' | 'classements';

const VUES: Array<{ cle: Vue; libelle: string }> = [
  { cle: 'accueil', libelle: 'Accueil' },
  { cle: 'saisie', libelle: 'Saisie' },
  { cle: 'classements', libelle: 'Classements' },
];

export function App() {
  const [vue, setVue] = useState<Vue>('accueil');
  const [sante, setSante] = useState<Sante | null>(null);
  const [horsLigne, setHorsLigne] = useState(!navigator.onLine);

  useEffect(() => {
    api
      .sante()
      .then(setSante)
      .catch(() => setSante(null));

    const majReseau = () => setHorsLigne(!navigator.onLine);
    window.addEventListener('online', majReseau);
    window.addEventListener('offline', majReseau);
    return () => {
      window.removeEventListener('online', majReseau);
      window.removeEventListener('offline', majReseau);
    };
  }, []);

  return (
    <div className="application">
      <header className="entete">
        <h1>TirScore</h1>
        <span className={`etat ${etatClasse(sante, horsLigne)}`}>
          {horsLigne ? 'hors ligne' : sante ? 'serveur joignable' : 'serveur injoignable'}
        </span>
      </header>

      <nav className="onglets">
        {VUES.map(({ cle, libelle }) => (
          <button
            key={cle}
            type="button"
            className={cle === vue ? 'onglet actif' : 'onglet'}
            onClick={() => setVue(cle)}
          >
            {libelle}
          </button>
        ))}
      </nav>

      <main className="contenu">
        {vue === 'accueil' && <Accueil />}
        {vue === 'saisie' && <Saisie />}
        {vue === 'classements' && <Classements />}
      </main>
    </div>
  );
}

function etatClasse(sante: Sante | null, horsLigne: boolean): string {
  if (horsLigne) return 'hors-ligne';
  return sante ? 'ok' : 'erreur';
}
