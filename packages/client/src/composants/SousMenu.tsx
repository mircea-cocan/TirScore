import { NavLink, Outlet } from 'react-router';

/**
 * Sous-navigation d'une partie. Le second niveau reste discret : c'est la partie choisie en haut
 * qui structure l'application, pas la page ouverte à l'intérieur.
 */
export function SousMenu({
  liens,
}: {
  liens: Array<{ chemin: string; libelle: string; exact?: boolean }>;
}) {
  return (
    <>
      <nav className="sous-onglets">
        {liens.map(({ chemin, libelle, exact }) => (
          <NavLink
            key={chemin}
            to={chemin}
            end={exact}
            className={({ isActive }) => (isActive ? 'sous-onglet actif' : 'sous-onglet')}
          >
            {libelle}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  );
}
