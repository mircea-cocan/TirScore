import { valeursSaisissables, type ScoringConfig } from '@tirscore/shared';
import { useEffect, useState } from 'react';
import { api, type EngagementDetail, type MatchListe } from '../api/client.js';
import { envoyerSerie } from '../api/file-attente.js';
import { ChampNombre, ChampSelection, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

/**
 * Écran de saisie, orienté pouce (§2, §6.2).
 *
 * Le geste attendu : choisir le match et le poste, saisir les coups d'une série au clavier de
 * valeurs, valider en fin de série. L'envoi passe par la file locale : une coupure réseau ne perd
 * pas la série (§6.3).
 */
export function Saisie() {
  const matchs = useChargement(() => api.matchs.lister());
  const [matchId, setMatchId] = useState<number | null>(null);
  const [engagementId, setEngagementId] = useState<number | null>(null);
  const [engagement, setEngagement] = useState<EngagementDetail | null>(null);
  const [ordreSerie, setOrdreSerie] = useState(1);
  const [saisie, setSaisie] = useState<Array<number | null>>([]);
  const [temps, setTemps] = useState<number | null>(null);
  const [etat, setEtat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  // Par défaut, le match le plus récent : c'est presque toujours celui qu'on tire.
  useEffect(() => {
    if (matchId === null && matchs.donnees && matchs.donnees.length > 0) {
      setMatchId(matchs.donnees.at(-1)!.id);
    }
  }, [matchs.donnees, matchId]);

  const engagements = useChargement(
    () => (matchId === null ? Promise.resolve([]) : api.matchs.engagements(matchId)),
    [matchId],
  );

  function ouvrir(id: number, ordreVise?: number) {
    setEngagementId(id);
    api.engagements
      .lire(id)
      .then((detail) => {
        setEngagement(detail);
        setErreur(null);
        const ordre =
          ordreVise ?? (detail.series.find((s) => !s.complete) ?? detail.series[0])?.ordre ?? 1;
        appliquerSerie(detail, ordre);
      })
      .catch((e: unknown) => setErreur(messageDErreur(e)));
  }

  function appliquerSerie(detail: EngagementDetail, ordre: number) {
    const serie = detail.series.find((s) => s.ordre === ordre);
    setOrdreSerie(ordre);
    setSaisie(serie ? serie.coups.map((c) => c.valeur) : []);
    setTemps(serie?.temps ?? null);
    setEtat(null);
  }

  async function valider() {
    if (!engagement) return;
    setEtat('Envoi…');
    setErreur(null);
    try {
      const { confirmee } = await envoyerSerie(engagement.id, ordreSerie, {
        valeurs: saisie,
        temps,
        version: engagement.version,
      });
      if (confirmee) {
        setEtat('Série enregistrée');
        ouvrir(engagement.id, ordreSerie);
      } else {
        setEtat('Série en attente — elle sera renvoyée à la reconnexion');
      }
    } catch (e: unknown) {
      setEtat(null);
      setErreur(messageDErreur(e));
    }
  }

  if (matchs.chargement && !matchs.donnees) return <Chargement />;
  if (matchs.donnees?.length === 0) {
    return (
      <Page titre="Saisie">
        <EtatVide message="Aucun match à saisir." />
      </Page>
    );
  }

  const serieCourante = engagement?.series.find((s) => s.ordre === ordreSerie) ?? null;
  const typeCourant = serieCourante
    ? (engagement?.typesSerie.find((t) => t.id === serieCourante.typeSerieId) ?? null)
    : null;
  const complete = saisie.every((v) => v !== null);

  return (
    <Page titre="Saisie">
      <Carte titre="Poste de saisie">
        <ChampSelection
          libelle="Match"
          valeur={matchId}
          options={(matchs.donnees ?? []).map((m) => ({
            valeur: m.id,
            libelle: `${etiquetteMatch(m)}`,
          }))}
          onChange={(id) => {
            setMatchId(id);
            setEngagement(null);
            setEngagementId(null);
          }}
        />

        <ChampSelection
          libelle="Tireur au poste"
          valeur={engagementId}
          vide="— choisir —"
          options={(engagements.donnees ?? []).map((e) => ({
            valeur: e.id,
            libelle: `Poste ${e.posteNumero} — ${e.tireur.nom} ${e.tireur.prenom}`,
          }))}
          onChange={(id) => ouvrir(id)}
        />
      </Carte>

      <MessageErreur message={erreur} />

      {engagement && serieCourante && (
        <Carte>
          <div className="entete-serie">
            <h3>
              Série {ordreSerie} — {serieCourante.nom}
            </h3>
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
                onClick={() => appliquerSerie(engagement, s.ordre)}
              >
                {s.ordre}
              </button>
            ))}
          </nav>

          <ClavierSerie
            scoringConfig={typeCourant?.scoringConfig ?? null}
            saisie={saisie}
            onChange={setSaisie}
          />

          {typeCourant?.scoringConfig.tempsRequis && (
            <ChampNombre
              libelle="Temps de la série (s)"
              valeur={temps}
              onChange={setTemps}
              min={0}
              pas={0.01}
              aide="Le score est points ÷ temps"
            />
          )}

          <button
            type="button"
            className="valider"
            onClick={() => void valider()}
            disabled={saisie.length === 0}
          >
            {complete ? 'Valider la série' : 'Enregistrer la saisie partielle'}
          </button>
          {etat && <p className="etat-envoi">{etat}</p>}
        </Carte>
      )}
    </Page>
  );
}

function etiquetteMatch(match: MatchListe): string {
  const date = new Date(match.moment);
  const jour = Number.isNaN(date.getTime())
    ? match.moment
    : date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  return `${jour} — ${match.competitionNom}`;
}

/**
 * Clavier de valeurs dérivé du type de série : les valeurs proposées sont exactement celles que le
 * `scoringConfig` autorise. Aucune règle de saisie n'est réécrite ici.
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
    // On avance seule la saisie : l'opérateur enchaîne les coups sans lever le pouce.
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
          // Domaine trop large pour un clavier : saisie numérique libre.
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
