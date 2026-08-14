import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router';

/**
 * Menu des parties de l'application.
 *
 * Il remplace la barre d'onglets, qui occupait une ligne en permanence pour un choix qu'on fait
 * rarement — trois fois dans une journée de match, quand on en fait trois. Sur le téléphone du pas
 * de tir, cette ligne vaut mieux ailleurs.
 *
 * Les entrées restent des `NavLink` : une fois la barre partie, la marque de la partie courante est
 * le seul repère qui subsiste.
 */

export interface EntreeMenu {
  chemin: string;
  libelle: string;
}

export function MenuPrincipal({ entrees }: { entrees: readonly EntreeMenu[] }) {
  const [ouvert, setOuvert] = useState(false);
  const conteneur = useRef<HTMLDivElement>(null);

  /**
   * Trois façons de refermer, et aucune n'est du décorum : un menu resté ouvert par-dessus le
   * clavier de saisie serait pire que la barre qu'il remplace.
   */
  useEffect(() => {
    if (!ouvert) return;

    const auClavier = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOuvert(false);
    };
    const auPointeur = (e: MouseEvent) => {
      if (!conteneur.current?.contains(e.target as Node)) setOuvert(false);
    };

    document.addEventListener('keydown', auClavier);
    document.addEventListener('mousedown', auPointeur);
    return () => {
      document.removeEventListener('keydown', auClavier);
      document.removeEventListener('mousedown', auPointeur);
    };
  }, [ouvert]);

  return (
    <div className="menu" ref={conteneur}>
      <button
        type="button"
        className="bouton-menu"
        aria-label={ouvert ? 'Fermer le menu' : 'Ouvrir le menu'}
        aria-expanded={ouvert}
        aria-controls="menu-principal"
        onClick={() => setOuvert((o) => !o)}
      >
        {/* Le symbole seul ne dit rien à un lecteur d'écran : d'où l'`aria-label` ci-dessus. */}
        <span aria-hidden="true">☰</span>
      </button>

      {ouvert && (
        <nav id="menu-principal" className="menu-principal">
          {entrees.map(({ chemin, libelle }) => (
            <NavLink
              key={chemin}
              to={chemin}
              className={({ isActive }) => (isActive ? 'entree-menu actif' : 'entree-menu')}
              onClick={() => setOuvert(false)}
            >
              {libelle}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
