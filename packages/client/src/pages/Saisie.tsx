import { valeursSaisissables, type ScoringConfig } from '@tirscore/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, type EngagementDetail, type LigneTableauDeBord } from '../api/client.js';
import { envoyerSerie } from '../api/file-attente.js';
import { ChampNombre, MessageErreur } from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { useCompetitionActive } from '../contexte/CompetitionActive.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';
import { formaterMoment } from './Matchs.js';

/** Un téléphone sert un stand pendant toute la vague : inutile de le redemander à chaque fois. */
const CLE_STAND = 'tirscore.stand-saisie';

/**
 * Saisie au pas de tir (§6.2).
 *
 * La compétition active et le match actif du stand étant connus, l'opérateur n'a qu'à désigner un
 * poste : c'est ce qu'il a sous les yeux. Le nom du tireur sert à confirmer, jamais à choisir.
 */
export function Saisie() {
  const { competition, chargement: chargementContexte } = useCompetitionActive();
  const stands = useChargement(() => api.contexte.stands(), [competition?.id]);
  const [standId, setStandId] = useState<number | null>(() => {
    const memorise = window.localStorage.getItem(CLE_STAND);
    return memorise === null ? null : Number(memorise);
  });
  const [engagementId, setEngagementId] = useState<number | null>(null);

  function choisirStand(id: number | null) {
    setStandId(id);
    setEngagementId(null);
    if (id === null) window.localStorage.removeItem(CLE_STAND);
    else window.localStorage.setItem(CLE_STAND, String(id));
  }

  if (chargementContexte || (stands.chargement && !stands.donnees)) return <Chargement />;

  if (!competition) {
    return (
      <Page titre="Saisie">
        <EtatVide message="Aucune compétition active.">
          <Link className="bouton" to="/configuration/competitions">
            Désigner une compétition
          </Link>
        </EtatVide>
      </Page>
    );
  }

  const liste = stands.donnees?.stands ?? [];
  const choisi = liste.find((s) => s.stand.id === standId) ?? null;

  if (!choisi) {
    return (
      <Page titre="Saisie" description="Choisir le stand servi par ce téléphone.">
        <MessageErreur message={stands.erreur} />
        <div className="segments">
          {liste.map((resume) => (
            <button
              key={resume.stand.id}
              type="button"
              className="segment"
              onClick={() => choisirStand(resume.stand.id)}
            >
              <span className="titre-segment">{resume.stand.nom}</span>
              <span className="sourdine">
                {resume.match
                  ? `${formaterMoment(resume.match.moment)} · ${resume.nbEngagements} tireurs`
                  : 'aucun match en cours'}
              </span>
            </button>
          ))}
        </div>
        {liste.length === 0 && <EtatVide message="Aucun stand enregistré." />}
      </Page>
    );
  }

  if (engagementId !== null) {
    return <SaisieSerie engagementId={engagementId} onRetour={() => setEngagementId(null)} />;
  }

  return (
    <ChoixPoste
      standId={choisi.stand.id}
      onChangerStand={() => choisirStand(null)}
      onChoisir={setEngagementId}
    />
  );
}

/** Grille des postes du match actif : elle annonce aussi ce qui reste à saisir. */
function ChoixPoste({
  standId,
  onChangerStand,
  onChoisir,
}: {
  standId: number;
  onChangerStand: () => void;
  onChoisir: (engagementId: number) => void;
}) {
  const detail = useChargement(() => api.contexte.stand(standId), [standId]);

  if (detail.chargement && !detail.donnees) return <Chargement />;
  if (detail.erreur) return <MessageErreur message={detail.erreur} />;
  if (!detail.donnees) return null;

  const stand = detail.donnees;

  return (
    <Page titre={stand.stand.nom}>
      <div className="fil">
        {stand.match ? (
          <>
            <b>{formaterMoment(stand.match.moment)}</b>
            <span>·</span>
            <span>{stand.match.disciplines.join(', ')}</span>
          </>
        ) : (
          <b>Aucun match en cours</b>
        )}
        <button type="button" className="fantome" onClick={onChangerStand}>
          Changer de stand
        </button>
      </div>

      {!stand.match ? (
        <EtatVide
          message={
            stand.prochain
              ? `Prochain match : ${formaterMoment(stand.prochain.moment)}.`
              : 'Aucun match programmé sur ce stand.'
          }
        />
      ) : stand.lignes.length === 0 ? (
        <EtatVide message="Aucun tireur engagé sur ce match." />
      ) : (
        <ul className="grille-postes-saisie">
          {[...stand.lignes]
            .sort((a, b) => a.posteNumero - b.posteNumero)
            .map((ligne) => (
              <li key={ligne.engagementId}>
                <button
                  type="button"
                  className="poste poste--occupe"
                  onClick={() => onChoisir(ligne.engagementId)}
                >
                  <span className="numero">Poste {ligne.posteNumero}</span>
                  <span className="nom">
                    {ligne.tireur.nom} {ligne.tireur.prenom}
                  </span>
                  <span className="progression">
                    {ligne.series.map((s) => (
                      <i
                        key={s.ordre}
                        className={s.complete ? 'faite' : s.entame ? 'cours' : undefined}
                      />
                    ))}
                  </span>
                  <span className="sourdine">{aSaisir(ligne)}</span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </Page>
  );
}

/** Ce qui reste à faire sur ce poste, en toutes lettres. */
function aSaisir(ligne: LigneTableauDeBord): string {
  const prochaine = ligne.series.find((s) => !s.complete);
  if (!prochaine) return `${ligne.total} · terminé`;
  return `${ligne.total} · série ${prochaine.ordre} à saisir`;
}

function SaisieSerie({ engagementId, onRetour }: { engagementId: number; onRetour: () => void }) {
  const [engagement, setEngagement] = useState<EngagementDetail | null>(null);
  const [ordreSerie, setOrdreSerie] = useState(1);
  const [saisie, setSaisie] = useState<Array<number | null>>([]);
  const [temps, setTemps] = useState<number | null>(null);
  const [etat, setEtat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  function ouvrir(ordreVise?: number) {
    api.engagements
      .lire(engagementId)
      .then((detail) => {
        setEngagement(detail);
        setErreur(null);
        const ordre =
          ordreVise ?? (detail.series.find((s) => !s.complete) ?? detail.series[0])?.ordre ?? 1;
        appliquer(detail, ordre);
      })
      .catch((e: unknown) => setErreur(messageDErreur(e)));
  }

  useEffect(ouvrir, [engagementId]);

  function appliquer(detail: EngagementDetail, ordre: number) {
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
        ouvrir(ordreSerie);
      } else {
        setEtat('Série en attente — elle sera renvoyée à la reconnexion');
      }
    } catch (e: unknown) {
      setEtat(null);
      setErreur(messageDErreur(e));
    }
  }

  if (!engagement) return <Chargement />;

  const serieCourante = engagement.series.find((s) => s.ordre === ordreSerie) ?? null;
  const typeCourant = serieCourante
    ? (engagement.typesSerie.find((t) => t.id === serieCourante.typeSerieId) ?? null)
    : null;
  const complete = saisie.length > 0 && saisie.every((v) => v !== null);
  // Sous-total de la phase en cours : ce que l'opérateur annonce au tireur en fin de groupe.
  const phaseCourante = engagement.phases.find((p) => p.ordresSeries.includes(ordreSerie)) ?? null;

  return (
    <Page titre={`Série ${ordreSerie} sur ${engagement.series.length}`}>
      <div className="fil">
        <button type="button" className="fantome" onClick={onRetour}>
          ‹ Postes
        </button>
        <b>{serieCourante?.nom}</b>
        {phaseCourante && (
          <span className="etiquette-phase">
            {phaseCourante.nom} · {phaseCourante.total} pts
          </span>
        )}
        <span className="total">{engagement.total} pts</span>
      </div>

      <MessageErreur message={erreur} />

      {serieCourante && (
        <Carte>
          <NavigationSeries
            engagement={engagement}
            ordreCourant={ordreSerie}
            onChoisir={(ordre) => appliquer(engagement, ordre)}
          />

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

/**
 * Pastilles des séries, regroupées par phase quand la discipline en définit (§9).
 * Le sous-total accompagne le libellé : c'est ce qu'on annonce au tireur en fin de groupe.
 */
function NavigationSeries({
  engagement,
  ordreCourant,
  onChoisir,
}: {
  engagement: EngagementDetail;
  ordreCourant: number;
  onChoisir: (ordre: number) => void;
}) {
  const puce = (ordre: number) => {
    const serie = engagement.series.find((s) => s.ordre === ordre)!;
    return (
      <button
        key={ordre}
        type="button"
        className={ordre === ordreCourant ? 'puce actif' : serie.complete ? 'puce faite' : 'puce'}
        onClick={() => onChoisir(ordre)}
      >
        {ordre}
      </button>
    );
  };

  if (engagement.phases.length === 0) {
    return <nav className="series">{engagement.series.map((s) => puce(s.ordre))}</nav>;
  }

  return (
    <div className="phases">
      {engagement.phases.map((phase) => (
        <div key={phase.ordre} className="phase">
          <div className="phase-tete">
            <span className="phase-nom">{phase.nom}</span>
            <span className={phase.complete ? 'phase-total' : 'phase-total partiel'}>
              {phase.total}
              {phase.complete ? '' : '…'}
            </span>
          </div>
          <nav className="series">{phase.ordresSeries.map(puce)}</nav>
        </div>
      ))}
    </div>
  );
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
    // La saisie avance seule : l'opérateur enchaîne les coups sans lever le pouce.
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
