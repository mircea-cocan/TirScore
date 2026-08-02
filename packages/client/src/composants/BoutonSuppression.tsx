import { useState, type ReactNode } from 'react';
import type { ImpactSuppression } from '../api/client.js';
import { messageDErreur } from '../hooks/useChargement.js';
import { MessageErreur } from './Formulaire.js';

/**
 * Suppression en deux temps.
 *
 * La cascade est totale : supprimer un club efface ses tireurs, donc leurs engagements et leurs
 * coups. Le premier clic interroge le serveur sur ce que l'opération détruirait ; le second
 * confirme en connaissance de cause. Rien n'est récupérable ensuite.
 */
export function BoutonSuppression({
  libelle,
  action = 'Supprimer',
  question,
  confirmation = 'Supprimer définitivement',
  chargerImpact,
  supprimer,
  onSupprime,
}: {
  /** Ce qu'on supprime, en toutes lettres : « le club Stand de tir du Val ». */
  libelle: string;
  /** Libellé du bouton, quand l'opération n'est pas une suppression pure et simple. */
  action?: string;
  /** Question posée, quand « Supprimer <libelle> ? » ne décrit pas assez l'opération. */
  question?: ReactNode;
  confirmation?: string;
  chargerImpact: () => Promise<ImpactSuppression>;
  supprimer: () => Promise<void>;
  onSupprime: () => void;
}) {
  const [impact, setImpact] = useState<ImpactSuppression | null>(null);
  const [ouvert, setOuvert] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function demander() {
    setEnCours(true);
    setErreur(null);
    try {
      setImpact(await chargerImpact());
      setOuvert(true);
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  async function confirmer() {
    setEnCours(true);
    try {
      await supprimer();
      setOuvert(false);
      onSupprime();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <>
      <button type="button" className="danger" disabled={enCours} onClick={() => void demander()}>
        {action}
      </button>
      {!ouvert && <MessageErreur message={erreur} />}

      {/* En surimpression : le résumé d'impact ne tiendrait pas dans une cellule de tableau. */}
      {ouvert && (
        <div className="voile" onClick={() => !enCours && setOuvert(false)}>
          <div
            className="confirmation"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <p>
              {question ?? (
                <>
                  Supprimer <strong>{libelle}</strong> ?
                </>
              )}
            </p>
            {impact && <ResumeImpact impact={impact} />}
            <MessageErreur message={erreur} />
            <div className="actions">
              <button
                type="button"
                className="danger"
                disabled={enCours}
                onClick={() => void confirmer()}
              >
                {enCours ? 'Suppression…' : confirmation}
              </button>
              <button type="button" disabled={enCours} onClick={() => setOuvert(false)}>
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function ResumeImpact({ impact }: { impact: ImpactSuppression }) {
  const lignes = [
    [impact.tireurs, 'tireur', 'tireurs'],
    [impact.disciplines, 'discipline', 'disciplines'],
    [impact.matchs, 'match', 'matchs'],
    [impact.engagements, 'engagement', 'engagements'],
    [impact.coups, 'coup saisi', 'coups saisis'],
  ] as const;

  const emportes = lignes.filter(([n]) => n > 0);
  if (emportes.length === 0) {
    return <p className="secondaire">Rien d’autre ne dépend de cet élément.</p>;
  }

  return (
    <>
      <p className="secondaire">Seront également supprimés, sans retour possible :</p>
      <ul className="impact">
        {emportes.map(([n, singulier, pluriel]) => (
          <li key={pluriel}>
            <strong>{n}</strong> {n === 1 ? singulier : pluriel}
          </li>
        ))}
      </ul>
    </>
  );
}
