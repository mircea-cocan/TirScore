import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type Competition } from '../api/client.js';

/**
 * Compétition active de l'instance.
 *
 * Elle est stockée en base, pas sur l'appareil : le club en mène une à la fois, et l'écran de
 * salle comme les téléphones de saisie doivent regarder la même. Ce contexte n'en est que le
 * miroir local, rafraîchi après chaque bascule.
 */

interface ValeurContexte {
  competition: Competition | null;
  chargement: boolean;
  /** Recharge depuis le serveur — après une activation faite ailleurs dans l'application. */
  rafraichir: () => void;
}

const Contexte = createContext<ValeurContexte>({
  competition: null,
  chargement: true,
  rafraichir: () => {},
});

export function FournisseurCompetitionActive({ children }: { children: ReactNode }) {
  const [competition, setCompetition] = useState<Competition | null>(null);
  const [chargement, setChargement] = useState(true);
  const [compteur, setCompteur] = useState(0);

  const rafraichir = useCallback(() => setCompteur((n) => n + 1), []);

  useEffect(() => {
    let annule = false;
    setChargement(true);

    api.contexte
      .competitionActive()
      .then((active) => {
        if (!annule) setCompetition(active);
      })
      .catch(() => {
        if (!annule) setCompetition(null);
      })
      .finally(() => {
        if (!annule) setChargement(false);
      });

    return () => {
      annule = true;
    };
  }, [compteur]);

  return <Contexte value={{ competition, chargement, rafraichir }}>{children}</Contexte>;
}

export function useCompetitionActive(): ValeurContexte {
  return use(Contexte);
}
