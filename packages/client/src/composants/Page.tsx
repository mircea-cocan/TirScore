import type { ReactNode } from 'react';

/** Cadre commun aux écrans : titre, action principale, contenu. */
export function Page({
  titre,
  description,
  action,
  children,
}: {
  titre: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="page">
      <header className="entete-page">
        <div className="titre-page">
          <h2>{titre}</h2>
          {description && <p className="secondaire">{description}</p>}
        </div>
        {action}
      </header>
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
