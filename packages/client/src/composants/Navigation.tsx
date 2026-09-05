import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router';

/**
 * Navigation de l'application — **un seul arbre**, deux présentations.
 *
 * Elle remplace le couple « menu des parties + ligne de sous-onglets », qui coupait la navigation en
 * deux gestes de nature différente pour une même intention : changer d'écran. Le panneau des parties
 * ne portait que trois entrées pendant que la ligne de sous-onglets en alignait jusqu'à sept, qui
 * débordaient sur une seconde ligne au téléphone — et on ne voyait jamais l'arborescence entière.
 *
 * Un seul balisage sert les deux formes : barre latérale permanente sur grand écran, tiroir
 * superposé en dessous du seuil. En dupliquer une seconde version ferait deux vérités à tenir.
 */

export interface SectionNavigation {
  chemin: string;
  libelle: string;
  /** Vide ⇒ la section est elle-même une destination, et se rend comme un lien de plein droit. */
  entrees: ReadonlyArray<{ chemin: string; libelle: string; exact?: boolean }>;
}

export function Navigation({ sections }: { sections: readonly SectionNavigation[] }) {
  const [ouvert, setOuvert] = useState(false);
  const conteneur = useRef<HTMLDivElement>(null);

  /**
   * Trois façons de refermer, et aucune n'est du décorum : un menu resté ouvert par-dessus le
   * clavier de saisie serait pire que la barre qu'il remplace. Sans effet quand la barre est
   * permanente — le CSS l'affiche alors quel que soit cet état.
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
        aria-controls="navigation"
        onClick={() => setOuvert((o) => !o)}
      >
        {/* Le symbole seul ne dit rien à un lecteur d'écran : d'où l'`aria-label` ci-dessus. */}
        <span aria-hidden="true">☰</span>
      </button>

      {/*
       * Toujours rendue, et non sous condition d'ouverture : la barre latérale doit être là sans
       * qu'on ait rien à ouvrir. C'est le CSS qui l'escamote quand le tiroir est fermé, en dessous
       * du seuil — `display: none` la retire aussi de l'arbre d'accessibilité.
       */}
      <nav id="navigation" className={ouvert ? 'navigation ouverte' : 'navigation'}>
        {sections.map((section) => (
          <div key={section.chemin} className="section-navigation">
            {section.entrees.length === 0 ? (
              /* Une partie sans écran à elle se rend comme une entrée, et non comme un intitulé :
                 sous une étiquette de section, elle passerait pour un titre sans contenu. */
              <NavLink
                to={section.chemin}
                className={({ isActive }) =>
                  isActive ? 'entree-menu partie-seule actif' : 'entree-menu partie-seule'
                }
                onClick={() => setOuvert(false)}
              >
                {section.libelle}
              </NavLink>
            ) : (
              <>
                {/* Un intitulé, pas un lien : ses entrées mènent déjà partout où il mènerait. */}
                <span className="partie">{section.libelle}</span>
                {section.entrees.map(({ chemin, libelle, exact }) => (
                  <NavLink
                    key={chemin}
                    to={chemin}
                    end={exact}
                    className={({ isActive }) => (isActive ? 'entree-menu actif' : 'entree-menu')}
                    onClick={() => setOuvert(false)}
                  >
                    {libelle}
                  </NavLink>
                ))}
              </>
            )}
          </div>
        ))}
      </nav>
    </div>
  );
}
