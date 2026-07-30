import { valeursSaisissables, type ScoringConfig } from '@tirscore/shared';
import { useEffect, useState } from 'react';
import { api, type EngagementDetail, type MatchListe } from '../api/client.js';
import { envoyerSerie } from '../api/file-attente.js';

/**
 * Écran de saisie — squelette de l'étape 4 du développement (§10).
 *
 * Le geste attendu : choisir le match et l'engagement, saisir les coups d'une série au clavier de
 * valeurs, valider en fin de série. L'envoi passe par la file locale : une coupure réseau ne perd
 * pas la série (§6.3).
 */
export function Saisie() {
  const [matchs, setMatchs] = useState<MatchListe[]>([]);
  const [matchId, setMatchId] = useState<number | null>(null);
  const [engagements, setEngagements] = useState<Array<{ id: number; libelle: string }>>([]);
  const [engagement, setEngagement] = useState<EngagementDetail | null>(null);
  const [ordreSerie, setOrdreSerie] = useState(1);
  const [saisie, setSaisie] = useState<Array<number | null>>([]);
  const [etat, setEtat] = useState<string | null>(null);

  useEffect(() => {
    api
      .matchs()
      .then((lesMatchs) => {
        setMatchs(lesMatchs);
        setMatchId(lesMatchs.at(-1)?.id ?? null);
      })
      .catch(() => setEtat('Serveur injoignable'));
  }, []);

  useEffect(() => {
    if (matchId === null) return;
    api
      .engagementsDuMatch(matchId)
      .then((liste) =>
        setEngagements(
          liste.map((e) => ({
            id: e.id,
            libelle: `Poste ${e.posteNumero} — ${e.tireur.nom} ${e.tireur.prenom} (${e.disciplineNom})`,
          })),
        ),
      )
      .catch(() => setEngagements([]));
  }, [matchId]);

  function ouvrirEngagement(id: number) {
    api
      .engagement(id)
      .then((detail) => {
        setEngagement(detail);
        const premiereIncomplete = detail.series.find((s) => !s.complete) ?? detail.series[0];
        choisirSerie(detail, premiereIncomplete?.ordre ?? 1);
      })
      .catch((e: unknown) => setEtat(e instanceof Error ? e.message : String(e)));
  }

  function choisirSerie(detail: EngagementDetail, ordre: number) {
    const serie = detail.series.find((s) => s.ordre === ordre);
    setOrdreSerie(ordre);
    setSaisie(serie ? serie.coups.map((c) => c.valeur) : []);
  }

  async function valider() {
    if (!engagement) return;
    setEtat('Envoi…');
    try {
      const { confirmee } = await envoyerSerie(engagement.id, ordreSerie, {
        valeurs: saisie,
        temps: null,
        version: engagement.version,
      });
      setEtat(
        confirmee ? 'Série enregistrée' : 'Série en attente — sera renvoyée à la reconnexion',
      );
      if (confirmee) ouvrirEngagement(engagement.id);
    } catch (e: unknown) {
      setEtat(e instanceof Error ? e.message : String(e));
    }
  }

  const serieCourante = engagement?.series.find((s) => s.ordre === ordreSerie) ?? null;

  return (
    <>
      <section className="carte">
        <h2>Poste de saisie</h2>

        <label className="champ">
          Match
          <select
            value={matchId ?? ''}
            onChange={(e) => {
              setMatchId(Number(e.target.value));
              setEngagement(null);
            }}
          >
            {matchs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.moment} — {m.competitionNom}
              </option>
            ))}
          </select>
        </label>

        <label className="champ">
          Tireur au poste
          <select
            value={engagement?.id ?? ''}
            onChange={(e) => ouvrirEngagement(Number(e.target.value))}
          >
            <option value="">— choisir —</option>
            {engagements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.libelle}
              </option>
            ))}
          </select>
        </label>
      </section>

      {engagement && serieCourante && (
        <section className="carte">
          <div className="entete-serie">
            <h2>
              Série {ordreSerie} — {serieCourante.nom}
            </h2>
            <span className="total">
              {serieCourante.total} pts · match {engagement.total}
            </span>
          </div>

          <nav className="series">
            {engagement.series.map((s) => (
              <button
                key={s.ordre}
                type="button"
                className={
                  s.ordre === ordreSerie ? 'puce actif' : s.complete ? 'puce faite' : 'puce'
                }
                onClick={() => choisirSerie(engagement, s.ordre)}
              >
                {s.ordre}
              </button>
            ))}
          </nav>

          <ClavierSerie
            scoringConfig={
              engagement.typesSerie.find((t) => t.id === serieCourante.typeSerieId)
                ?.scoringConfig ?? null
            }
            saisie={saisie}
            onChange={setSaisie}
          />

          <button type="button" className="valider" onClick={() => void valider()}>
            Valider la série
          </button>
          {etat && <p className="etat-envoi">{etat}</p>}
        </section>
      )}
    </>
  );
}

/**
 * Clavier de valeurs dérivé du type de série : les valeurs proposées sont exactement celles que le
 * `scoring_config` autorise. Aucune règle de saisie n'est réécrite ici.
 */
function ClavierSerie({
  scoringConfig,
  saisie,
  onChange,
}: {
  scoringConfig: ScoringConfig | null;
  saisie: Array<number | null>;
  onChange: (valeurs: Array<number | null>) => void;
}) {
  const [coupActif, setCoupActif] = useState(0);
  const valeurs = scoringConfig ? valeursSaisissables(scoringConfig.valeurs) : null;

  function poser(valeur: number | null) {
    const copie = [...saisie];
    copie[coupActif] = valeur;
    onChange(copie);
    setCoupActif((precedent) => Math.min(precedent + 1, saisie.length - 1));
  }

  return (
    <>
      <ol className="coups">
        {saisie.map((valeur, index) => (
          <li key={index}>
            <button
              type="button"
              className={index === coupActif ? 'coup actif' : 'coup'}
              onClick={() => setCoupActif(index)}
            >
              {valeur ?? '·'}
            </button>
          </li>
        ))}
      </ol>

      <div className="clavier">
        {valeurs === null ? (
          // Domaine trop large pour un clavier : la saisie numérique libre prendra le relais.
          <input
            type="number"
            inputMode="decimal"
            onChange={(e) => poser(e.target.value === '' ? null : Number(e.target.value))}
          />
        ) : (
          [...valeurs].reverse().map((valeur) => (
            <button key={valeur} type="button" onClick={() => poser(valeur)}>
              {valeur}
            </button>
          ))
        )}
        <button type="button" className="effacer" onClick={() => poser(null)}>
          effacer
        </button>
      </div>
    </>
  );
}
