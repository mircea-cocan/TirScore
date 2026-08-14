import type { ReactNode } from 'react';

/**
 * Cadre commun aux écrans : titre, action principale, contenu.
 *
 * Le titre est facultatif : l'écran de saisie n'en porte pas, l'espace vertical y étant plus utile
 * au clavier qu'à un intitulé que les pastilles de séries disent déjà.
 */
export function Page({
  titre,
  description,
  action,
  children,
}: {
  titre?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const enTete = titre !== undefined || description !== undefined || action !== undefined;

  return (
    <section className="page">
      {enTete && (
        <header className="entete-page">
          <div className="titre-page">
            {titre !== undefined && <h2>{titre}</h2>}
            {description && <p className="secondaire">{description}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Carte({ titre, children }: { titre?: string; children: ReactNode }) {
  return (
    <div className="carte">
      {titre && <h3>{titre}</h3>}
      {children}
    </div>
  );
}

export function EtatVide({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className="carte etat-vide">
      <p>{message}</p>
      {children}
    </div>
  );
}

export function Chargement() {
  return <div className="carte secondaire">Chargement…</div>;
}
