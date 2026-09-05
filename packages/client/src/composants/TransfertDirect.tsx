import type { Competition, RapportImportCompetition } from '@tirscore/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { messageDErreur } from '../hooks/useChargement.js';
import {
  competitionsDuClub,
  pousserVersLeClub,
  serveurJoignable,
  tirerDuClub,
} from '../local/transfert.js';
import { AvertissementPostes, ResumeBilan } from './ImportExport.js';
import { MessageErreur } from './Formulaire.js';
import { Carte } from './Page.js';

/**
 * Transfert direct appareil ↔ serveur du club, sans manipuler de fichier.
 *
 * N'apparaît que si le serveur répond : loin du club, le canal fichier reste le bon, et proposer
 * un bouton qui échouerait ne rendrait service à personne.
 *
 * Dans les deux sens, l'aperçu précède l'écriture — la règle de tout l'import de TirScore.
 */

type Sens = 'vers-le-club' | 'depuis-le-club';

export function TransfertDirect({ onImporte }: { onImporte: () => void }) {
  const [joignable, setJoignable] = useState<boolean | null>(null);
  const [sens, setSens] = useState<Sens>('vers-le-club');
  const [locales, setLocales] = useState<Competition[]>([]);
  const [distantes, setDistantes] = useState<Competition[]>([]);
  const [choisie, setChoisie] = useState<number | null>(null);
  const [rapport, setRapport] = useState<RapportImportCompetition | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [listesLues, setListesLues] = useState(false);

  useEffect(() => {
    let annule = false;

    async function charger() {
      const ok = await serveurJoignable();
      if (annule) return;
      setJoignable(ok);
      if (!ok) return;

      // Aucune erreur n'est avalée ici : un échec de lecture et une liste vide se ressemblent
      // à l'écran, alors qu'ils ne demandent pas du tout la même chose à l'opérateur.
      try {
        const [ici, auClub] = await Promise.all([api.competitions.lister(), competitionsDuClub()]);
        if (annule) return;
        setLocales(ici);
        setDistantes(auClub);
        setListesLues(true);
      } catch (e: unknown) {
        if (!annule) setErreur(messageDErreur(e));
      }
    }

    void charger();
    return () => {
      annule = true;
    };
  }, []);

  const liste = sens === 'vers-le-club' ? locales : distantes;

  function changerDeSens(nouveau: Sens) {
    setSens(nouveau);
    setChoisie(null);
    setRapport(null);
    setErreur(null);
  }

  /** `apercu: true` puis, sur confirmation, `apercu: false` — jamais l'écriture directement. */
  const transferer = useCallback(
    async (competitionId: number, direction: Sens, apercu: boolean) => {
      if (direction === 'vers-le-club') {
        const document = await api.echange.exporterCompetition(competitionId);
        return pousserVersLeClub(document, 'remplacer', apercu);
      }
      const document = await tirerDuClub(competitionId);
      return api.echange.importerCompetition(document, 'remplacer', apercu);
    },
    [],
  );

  /**
   * L'aperçu se calcule dès qu'une compétition est choisie, comme partout ailleurs dans
   * l'application : choisir un fichier d'import déclenche le sien sans qu'on ait à le demander.
   * Il l'exigeait ici par un bouton séparé, ce qui laissait « Transférer » grisé sans explication.
   */
  useEffect(() => {
    if (choisie === null) return;
    let annule = false;

    setEnCours(true);
    setRapport(null);
    setErreur(null);

    transferer(choisie, sens, true)
      .then((r) => {
        // Un aperçu qui arrive après un changement de sélection décrirait une autre compétition
        // que celle affichée — et activerait « Transférer » sur cette foi-là.
        if (!annule) setRapport(r);
      })
      .catch((e: unknown) => {
        if (!annule) setErreur(messageDErreur(e));
      })
      .finally(() => {
        if (!annule) setEnCours(false);
      });

    return () => {
      annule = true;
    };
  }, [choisie, sens, transferer]);

  async function appliquer() {
    if (choisie === null) return;
    setEnCours(true);
    setErreur(null);
    try {
      setRapport(await transferer(choisie, sens, false));
      if (sens === 'depuis-le-club') onImporte();
    } catch (e: unknown) {
      setRapport(null);
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  if (joignable === null) {
    return (
      <Carte titre="Transfert direct">
        <p className="secondaire">Recherche du serveur du club…</p>
      </Carte>
    );
  }

  if (!joignable) {
    return (
      <Carte titre="Transfert direct">
        <p className="secondaire">
          Le serveur du club n’est pas joignable depuis cet appareil. Passer par le fichier
          d’échange, depuis l’écran Compétitions.
        </p>
      </Carte>
    );
  }

  return (
    <Carte titre="Transfert direct">
      <p className="secondaire">
        Le serveur du club répond : la compétition peut voyager sans passer par un fichier.
      </p>

      <div className="segments">
        {(
          [
            ['vers-le-club', 'Verser au club'],
            ['depuis-le-club', 'Emporter du club'],
          ] as const
        ).map(([valeur, libelle]) => (
          <button
            key={valeur}
            type="button"
            className="segment"
            aria-current={sens === valeur}
            onClick={() => changerDeSens(valeur)}
          >
            {libelle}
          </button>
        ))}
      </div>

      {liste.length === 0 ? (
        <p className="secondaire">
          {!listesLues
            ? 'La liste des compétitions n’a pas pu être lue.'
            : sens === 'vers-le-club'
              ? 'Aucune compétition sur cet appareil.'
              : 'Aucune compétition sur le serveur du club.'}
        </p>
      ) : (
        <label className="champ">
          Compétition
          <select
            value={choisie ?? ''}
            onChange={(e) => {
              setChoisie(e.target.value === '' ? null : Number(e.target.value));
              setRapport(null);
            }}
          >
            <option value="">— choisir —</option>
            {liste.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nom} · {c.annee}
              </option>
            ))}
          </select>
        </label>
      )}

      <MessageErreur message={erreur} />

      {rapport && (
        <div className={rapport.apercu ? 'apercu' : 'apercu applique'}>
          <p>
            <strong>{rapport.apercu ? 'Ce que le transfert ferait' : 'Transfert effectué'}</strong>
          </p>
          <ResumeBilan titre="Tireurs" bilan={rapport.tireurs} />
          <ResumeBilan titre="Matchs" bilan={rapport.matchs} />
          <p className="bilan">
            <span className="bilan-titre">Coups</span>
            <span className="bilan-part">
              <strong>{rapport.coupsEcrits}</strong> écrits
            </span>
          </p>
          <AvertissementPostes rapport={rapport} />
          {rapport.anomalies.length > 0 && (
            <p className="avertissement">
              {rapport.anomalies.length} anomalie{rapport.anomalies.length > 1 ? 's' : ''} :{' '}
              {rapport.anomalies[0]}
            </p>
          )}
        </div>
      )}

      <div className="actions">
        <button
          type="button"
          className="principal"
          disabled={enCours || choisie === null || rapport === null || !rapport.apercu}
          onClick={() => void appliquer()}
        >
          {enCours ? 'Calcul…' : 'Transférer'}
        </button>
      </div>

      <p className="aide">
        Le sens « verser au club » recalcule les totaux sur le serveur, depuis les coups : rien
        n’est recopié à l’aveugle. Tout est désigné par nom et par licence, jamais par identifiant.
      </p>
    </Carte>
  );
}
