import { useCallback, useEffect, useState } from 'react';
import { ErreurApi } from '../api/client.js';

/**
 * Chargement de données avec état d'erreur et rechargement manuel.
 *
 * Volontairement minimal : pas de cache ni de bibliothèque de requêtes. Le serveur est sur le
 * réseau local, les volumes tiennent en quelques centaines de lignes, et le rafraîchissement
 * périodique suffit (§3).
 */

export interface Chargement<T> {
  donnees: T | null;
  chargement: boolean;
  erreur: string | null;
  recharger: () => void;
}

export function messageDErreur(erreur: unknown): string {
  if (erreur instanceof ErreurApi) return erreur.message;
  if (erreur instanceof Error) return erreur.message;
  return String(erreur);
}

export function useChargement<T>(
  charger: () => Promise<T>,
  dependances: readonly unknown[] = [],
): Chargement<T> {
  const [donnees, setDonnees] = useState<T | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [compteur, setCompteur] = useState(0);

  const recharger = useCallback(() => setCompteur((n) => n + 1), []);

  useEffect(() => {
    let annule = false;
    setChargement(true);

    charger()
      .then((resultat) => {
        if (annule) return;
        setDonnees(resultat);
        setErreur(null);
      })
      .catch((e: unknown) => {
        if (annule) return;
        setErreur(messageDErreur(e));
      })
      .finally(() => {
        if (!annule) setChargement(false);
      });

    // Le composant peut être démonté avant la fin de l'appel : on ignore alors la réponse.
    return () => {
      annule = true;
    };
    // `charger` est volontairement hors des dépendances : c'est l'appelant qui déclare, via
    // `dependances`, ce qui doit relancer l'appel.
  }, [compteur, ...dependances]);

  return { donnees, chargement, erreur, recharger };
}
