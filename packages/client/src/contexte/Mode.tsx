import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react';
import { definirTransport, retablirTransportReseau } from '../api/client.js';
import { creerTransportLocal } from '../local/routeur.js';
import {
  ouvrirSessionLocale,
  rechargerApresEnregistrement,
  type SessionLocale,
} from '../local/session.js';

/**
 * Mode de fonctionnement de l'appareil.
 *
 * - **club** : les appels partent vers le serveur du club. C'est le mode historique.
 * - **autonome** : tout se passe sur l'appareil, dans une base SQLite embarquée. Aucun appel réseau.
 *
 * Le mode est **choisi explicitement** et mémorisé sur l'appareil. Il n'est jamais deviné : une
 * bascule automatique à la perte du réseau serait le pire des comportements, l'opérateur croirait
 * écrire dans la base du club alors qu'il écrirait sur son téléphone — ou l'inverse.
 */

export type Mode = 'club' | 'autonome';

const CLE_MODE = 'tirscore.mode';

function modeMemorise(): Mode {
  return localStorage.getItem(CLE_MODE) === 'autonome' ? 'autonome' : 'club';
}

interface ValeurContexte {
  mode: Mode;
  /** Session locale ouverte — en mode autonome seulement. */
  session: SessionLocale | null;
  /** D'où vient la base locale ; `precedent` signale une reprise sur le filet de sécurité. */
  origine: SessionLocale['origine'] | null;
  basculer: (mode: Mode) => void;
  /**
   * Recharge la page après avoir enregistré la base.
   *
   * **Le seul rechargement autorisé en mode autonome.** Un `window.location.reload()` direct
   * emporterait la base en mémoire avant que l'écriture différée n'ait servi.
   */
  rechargerApresEnregistrement: () => Promise<void>;
}

const Contexte = createContext<ValeurContexte>({
  mode: 'club',
  session: null,
  origine: null,
  basculer: () => {},
  rechargerApresEnregistrement: async () => {},
});

type Etat =
  | { phase: 'ouverture' }
  | { phase: 'prete'; mode: Mode; session: SessionLocale | null }
  | { phase: 'echec'; message: string };

export function FournisseurMode({ children }: { children: ReactNode }) {
  const [etat, setEtat] = useState<Etat>({ phase: 'ouverture' });
  const sessionCourante = etat.phase === 'prete' ? etat.session : null;

  const recharger = useCallback(
    () => rechargerApresEnregistrement(sessionCourante),
    [sessionCourante],
  );

  /**
   * Bascule et recharge l'application.
   *
   * Le rechargement est délibéré : tous les écrans ont en mémoire des données venues de l'autre
   * moteur, et il n'existe pas de façon fiable de toutes les invalider. Changer de mode est un
   * geste rare et volontaire ; repartir d'une page propre est ce qui se raisonne le mieux.
   *
   * Déclarée **dans** le fournisseur pour voir la session : sans elle, elle ne pourrait pas
   * enregistrer avant de recharger, et basculer juste après une saisie perdrait les derniers coups.
   */
  const basculer = useCallback(
    (vers: Mode) => {
      localStorage.setItem(CLE_MODE, vers);
      void recharger();
    },
    [recharger],
  );

  useEffect(() => {
    let annule = false;

    if (modeMemorise() === 'club') {
      retablirTransportReseau();
      setEtat({ phase: 'prete', mode: 'club', session: null });
      return;
    }

    ouvrirSessionLocale()
      .then((session) => {
        if (annule) {
          void session.fermer();
          return;
        }
        definirTransport(creerTransportLocal(session));
        setEtat({ phase: 'prete', mode: 'autonome', session });
      })
      .catch((erreur: unknown) => {
        // Surtout pas de repli silencieux vers le mode club : l'opérateur croirait travailler hors
        // ligne et enverrait sa saisie sur le serveur, ou la perdrait. On s'arrête et on le dit.
        if (!annule) {
          setEtat({
            phase: 'echec',
            message: erreur instanceof Error ? erreur.message : String(erreur),
          });
        }
      });

    return () => {
      annule = true;
    };
  }, []);

  // Android peut tuer l'application sans prévenir : on force l'enregistrement dès qu'elle passe en
  // arrière-plan, plutôt que d'attendre l'échéance du report. Ce n'est qu'un filet — la promesse ne
  // survit pas toujours à la destruction de la page —, jamais la seule protection : les
  // rechargements que l'application déclenche elle-même passent par `rechargerApresEnregistrement`.
  useEffect(() => {
    if (!sessionCourante) return;
    const vider = () => void sessionCourante.enregistrerMaintenant();
    document.addEventListener('visibilitychange', vider);
    window.addEventListener('pagehide', vider);
    return () => {
      document.removeEventListener('visibilitychange', vider);
      window.removeEventListener('pagehide', vider);
    };
  }, [sessionCourante]);

  if (etat.phase === 'ouverture') {
    return <p className="carte">Ouverture de la base de l’appareil…</p>;
  }

  if (etat.phase === 'echec') {
    return (
      <div className="carte">
        <p className="message-erreur">Le moteur autonome n’a pas pu démarrer : {etat.message}</p>
        <p className="aide">
          Rien n’a été perdu : la base de l’appareil reste enregistrée. Repasser en mode club pour
          continuer à travailler avec le serveur.
        </p>
        <button type="button" className="bouton" onClick={() => basculer('club')}>
          Repasser en mode club
        </button>
      </div>
    );
  }

  return (
    <Contexte
      value={{
        mode: etat.mode,
        session: etat.session,
        origine: etat.session?.origine ?? null,
        basculer,
        rechargerApresEnregistrement: recharger,
      }}
    >
      {children}
    </Contexte>
  );
}

export function useMode(): ValeurContexte {
  return use(Contexte);
}
