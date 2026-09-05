import {
  comptageTouche,
  hitFactorZones,
  precisionAnneaux,
  precisionDecimale,
  pointsMaximum,
  type Bareme,
  type FamilleScore,
  type RegleMouche,
  type ScoringConfig,
  type TypeSerie,
  type ValeursAutorisees,
} from '@tirscore/shared';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client.js';
import { BoutonSuppression } from '../composants/BoutonSuppression.js';
import {
  BarreActions,
  Champ,
  ChampNombre,
  ChampSelection,
  ChampTexte,
  MessageErreur,
} from '../composants/Formulaire.js';
import { Carte, Chargement, EtatVide, Page } from '../composants/Page.js';
import { messageDErreur, useChargement } from '../hooks/useChargement.js';

const LIBELLE_FAMILLE: Record<FamilleScore, string> = {
  precision: 'Précision (anneaux)',
  comptage: 'Comptage (touché / manqué)',
  hit_factor: 'Hit factor (points ÷ temps)',
};

/** Modèles prêts à l'emploi, pour ne pas repartir d'une configuration vide. */
const MODELES: Array<{ cle: string; libelle: string; config: ScoringConfig }> = [
  { cle: 'anneaux', libelle: 'Anneaux 0–10', config: precisionAnneaux() },
  { cle: 'decimale', libelle: 'Anneaux décimaux 0–10.9', config: precisionDecimale() },
  { cle: 'touche', libelle: 'Touché = 1 point', config: comptageTouche(1) },
  { cle: 'gong', libelle: 'Touché = 20 points', config: comptageTouche(20) },
  { cle: 'tsv', libelle: 'Zones TSV chronométrées', config: hitFactorZones() },
];

/**
 * Catalogue des types de série : c'est ici que vit tout le scoring (§4.2).
 * Ajouter une variante de discipline se fait en créant un type de série, sans toucher au code.
 */
export function TypesSerie() {
  const { donnees, chargement, erreur, recharger } = useChargement(() => api.typesSerie.lister());
  const [edite, setEdite] = useState<TypeSerie | 'nouveau' | null>(null);

  if (chargement && !donnees) return <Chargement />;

  // Le type en cours de modification, s'il y en a un : c'est sa ligne que le formulaire remplace.
  // La création n'a aucune ligne à prendre et reste en tête.
  const enEdition = edite !== null && edite !== 'nouveau' ? edite : null;

  return (
    <Page
      titre="Types de série"
      description="Élément de catalogue réutilisable : cible, nombre de coups, valeurs autorisées et barème."
      action={
        <button type="button" className="principal" onClick={() => setEdite('nouveau')}>
          Nouveau type de série
        </button>
      }
    >
      <MessageErreur message={erreur} />

      {edite === 'nouveau' && (
        <FormulaireTypeSerie
          typeSerie={null}
          onTermine={() => {
            setEdite(null);
            recharger();
          }}
          onAnnule={() => setEdite(null)}
        />
      )}

      {donnees?.length === 0 ? (
        <EtatVide message="Le catalogue est vide." />
      ) : (
        <Carte>
          <table className="tableau">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Famille</th>
                <th>Coups</th>
                <th>Maximum</th>
                <th className="colonne-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {donnees?.map((type) =>
                // Le formulaire remplace la ligne qu'il modifie, sur toute la largeur du tableau :
                // ce qui la précède ne bouge pas, et les champs s'ouvrent sous les yeux.
                enEdition?.id === type.id ? (
                  <tr key={type.id} className="ligne-edition">
                    <td colSpan={5}>
                      <FormulaireTypeSerie
                        typeSerie={type}
                        onTermine={() => {
                          setEdite(null);
                          recharger();
                        }}
                        onAnnule={() => setEdite(null)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={type.id}>
                    <td>
                      {type.nom}
                      {type.cible && <span className="secondaire"> · {type.cible}</span>}
                    </td>
                    <td>{LIBELLE_FAMILLE[type.familleScore]}</td>
                    <td>
                      {type.nbCoups}
                      {type.nbCoupsRetenus !== null && (
                        <span className="secondaire"> dont {type.nbCoupsRetenus} retenus</span>
                      )}
                    </td>
                    <td>
                      {pointsMaximum(type.scoringConfig, type.nbCoupsRetenus ?? type.nbCoups)} pts
                    </td>
                    <td className="colonne-actions">
                      <button type="button" onClick={() => setEdite(type)}>
                        Modifier
                      </button>
                      <BoutonSuppression
                        libelle={`le type de série « ${type.nom} »`}
                        chargerImpact={() => api.typesSerie.impact(type.id)}
                        supprimer={() => api.typesSerie.supprimer(type.id)}
                        onSupprime={recharger}
                      />
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </Carte>
      )}
    </Page>
  );
}

function FormulaireTypeSerie({
  typeSerie,
  onTermine,
  onAnnule,
}: {
  typeSerie: TypeSerie | null;
  onTermine: () => void;
  onAnnule: () => void;
}) {
  const [nom, setNom] = useState(typeSerie?.nom ?? '');
  const [famille, setFamille] = useState<FamilleScore>(typeSerie?.familleScore ?? 'precision');
  const [cible, setCible] = useState(typeSerie?.cible ?? '');
  const [nbCoups, setNbCoups] = useState<number | null>(typeSerie?.nbCoups ?? 10);
  const [nbCoupsRetenus, setNbCoupsRetenus] = useState<number | null>(
    typeSerie?.nbCoupsRetenus ?? null,
  );
  const [config, setConfig] = useState<ScoringConfig>(
    typeSerie?.scoringConfig ?? precisionAnneaux(),
  );
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(evenement: FormEvent) {
    evenement.preventDefault();
    if (nbCoups === null) return;
    setEnCours(true);
    setErreur(null);
    try {
      const payload = {
        nom,
        familleScore: famille,
        cible: cible.trim() === '' ? null : cible,
        nbCoups,
        nbCoupsRetenus,
        scoringConfig: { ...config, tempsRequis: famille === 'hit_factor' },
      };
      if (typeSerie) await api.typesSerie.modifier(typeSerie.id, payload);
      else await api.typesSerie.creer(payload);
      onTermine();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Carte titre={typeSerie ? `Modifier « ${typeSerie.nom} »` : 'Nouveau type de série'}>
      <form onSubmit={(e) => void enregistrer(e)}>
        <div className="grille-champs">
          <ChampTexte libelle="Nom" valeur={nom} onChange={setNom} requis />
          <ChampTexte
            libelle="Cible"
            valeur={cible}
            onChange={setCible}
            aide="Ex. C50, D80 — facultatif"
          />
          <ChampSelection
            libelle="Famille de score"
            valeur={famille}
            options={(Object.keys(LIBELLE_FAMILLE) as FamilleScore[]).map((f) => ({
              valeur: f,
              libelle: LIBELLE_FAMILLE[f],
            }))}
            onChange={setFamille}
          />
          <ChampNombre
            libelle="Nombre de coups"
            valeur={nbCoups}
            onChange={setNbCoups}
            min={1}
            requis
          />
          <ChampNombre
            libelle="Coups retenus"
            valeur={nbCoupsRetenus}
            onChange={setNbCoupsRetenus}
            min={1}
            aide="Vide = tous comptent. Cas TAR : 13 coups dont 10 retenus."
          />
        </div>

        <h4>Barème</h4>
        <Champ libelle="Partir d’un modèle" aide="Remplace la configuration ci-dessous">
          <select
            value=""
            onChange={(e) => {
              const modele = MODELES.find((m) => m.cle === e.target.value);
              if (modele) setConfig(modele.config);
            }}
          >
            <option value="">— choisir un modèle —</option>
            {MODELES.map((m) => (
              <option key={m.cle} value={m.cle}>
                {m.libelle}
              </option>
            ))}
          </select>
        </Champ>

        <EditeurValeurs
          valeurs={config.valeurs}
          onChange={(valeurs) => setConfig({ ...config, valeurs })}
        />
        <EditeurBareme
          bareme={config.bareme}
          onChange={(bareme) => setConfig({ ...config, bareme })}
        />

        <EditeurMouche
          mouche={config.mouche}
          onChange={(mouche) => setConfig({ ...config, mouche })}
        />

        <ChampNombre
          libelle="Seuil du « 10 »"
          valeur={config.seuilDix}
          onChange={(seuilDix) => setConfig({ ...config, seuilDix })}
          pas={0.1}
          aide="Sert au départage. Vide si la notion ne s’applique pas."
        />

        {famille === 'hit_factor' && (
          <p className="secondaire">
            Le temps de chaque série sera obligatoire à la saisie : le score est points ÷ temps.
          </p>
        )}

        <MessageErreur message={erreur} />
        <BarreActions>
          <button type="submit" className="principal" disabled={enCours}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          <button type="button" onClick={onAnnule}>
            Annuler
          </button>
        </BarreActions>
      </form>
    </Carte>
  );
}

function EditeurValeurs({
  valeurs,
  onChange,
}: {
  valeurs: ValeursAutorisees;
  onChange: (valeurs: ValeursAutorisees) => void;
}) {
  return (
    <>
      <ChampSelection
        libelle="Valeurs saisissables"
        valeur={valeurs.type}
        options={[
          { valeur: 'intervalle', libelle: 'Intervalle régulier (anneaux)' },
          { valeur: 'enumeration', libelle: 'Liste de valeurs (zones, touché/manqué)' },
        ]}
        onChange={(type) =>
          onChange(
            type === 'intervalle'
              ? { type: 'intervalle', min: 0, max: 10, pas: 1 }
              : { type: 'enumeration', valeurs: [0, 1] },
          )
        }
      />

      {valeurs.type === 'intervalle' ? (
        <div className="grille-champs">
          <ChampNombre
            libelle="Minimum"
            valeur={valeurs.min}
            onChange={(min) => onChange({ ...valeurs, min: min ?? 0 })}
            pas={0.1}
          />
          <ChampNombre
            libelle="Maximum"
            valeur={valeurs.max}
            onChange={(max) => onChange({ ...valeurs, max: max ?? 0 })}
            pas={0.1}
          />
          <ChampNombre
            libelle="Pas"
            valeur={valeurs.pas}
            onChange={(pas) => onChange({ ...valeurs, pas: pas ?? 1 })}
            pas={0.1}
            aide="1 pour des anneaux entiers, 0.1 en finale décimale"
          />
        </div>
      ) : (
        <ChampTexte
          libelle="Valeurs autorisées"
          valeur={valeurs.valeurs.join(', ')}
          onChange={(texte) =>
            onChange({
              type: 'enumeration',
              valeurs: texte
                .split(',')
                .map((v) => Number(v.trim()))
                .filter((v) => Number.isFinite(v)),
            })
          }
          aide="Séparées par des virgules, ex. 0, 2, 3, 5"
        />
      )}
    </>
  );
}

/**
 * Règle de mouche. Le choix décisif est le second : sur une cible à anneaux entiers, aucun seuil ne
 * peut retrouver la mouche — un 10 mouche et un 10 ordinaire s'écrivent tous deux « 10 ».
 */
function EditeurMouche({
  mouche,
  onChange,
}: {
  mouche: RegleMouche;
  onChange: (mouche: RegleMouche) => void;
}) {
  return (
    <>
      <ChampSelection
        libelle="Mouche / centre"
        valeur={mouche.type}
        options={[
          { valeur: 'aucune', libelle: 'La cible n’en a pas' },
          { valeur: 'deduite', libelle: 'Déduite de la valeur (cible décimale)' },
          { valeur: 'saisie', libelle: 'Saisie avec le coup (anneaux entiers)' },
        ]}
        onChange={(type) =>
          onChange(
            type === 'aucune'
              ? { type: 'aucune' }
              : type === 'deduite'
                ? { type: 'deduite', seuil: 10.9 }
                : { type: 'saisie', valeurMinimale: 10 },
          )
        }
      />

      {mouche.type === 'deduite' && (
        <ChampNombre
          libelle="Seuil de mouche"
          valeur={mouche.seuil}
          onChange={(seuil) => onChange({ ...mouche, seuil: seuil ?? 0 })}
          pas={0.1}
          aide="Valeur à partir de laquelle le coup est une mouche, ex. 10.9 en finale ISSF"
        />
      )}

      {mouche.type === 'saisie' && (
        <ChampNombre
          libelle="Valeur minimale"
          valeur={mouche.valeurMinimale}
          onChange={(valeurMinimale) => onChange({ ...mouche, valeurMinimale })}
          pas={0.1}
          aide="Valeur en dessous de laquelle la mouche est refusée à la saisie. Vide = aucune limite."
        />
      )}
    </>
  );
}

function EditeurBareme({
  bareme,
  onChange,
}: {
  bareme: Bareme;
  onChange: (bareme: Bareme) => void;
}) {
  return (
    <>
      <ChampSelection
        libelle="Conversion valeur → points"
        valeur={bareme.type}
        options={[
          { valeur: 'identite', libelle: 'Les points valent la valeur saisie' },
          { valeur: 'touche', libelle: 'Touché = valeur fixe, sinon 0' },
          { valeur: 'table', libelle: 'Table explicite' },
        ]}
        onChange={(type) =>
          onChange(
            type === 'identite'
              ? { type: 'identite' }
              : type === 'touche'
                ? { type: 'touche', valeurTouche: 1, seuilTouche: 1 }
                : { type: 'table', table: {}, defaut: 0 },
          )
        }
      />

      {bareme.type === 'touche' && (
        <div className="grille-champs">
          <ChampNombre
            libelle="Points par touché"
            valeur={bareme.valeurTouche}
            onChange={(valeurTouche) => onChange({ ...bareme, valeurTouche: valeurTouche ?? 0 })}
          />
          <ChampNombre
            libelle="Seuil de touché"
            valeur={bareme.seuilTouche}
            onChange={(seuilTouche) => onChange({ ...bareme, seuilTouche: seuilTouche ?? 1 })}
            aide="Valeur brute à partir de laquelle le coup compte comme touché"
          />
        </div>
      )}

      {bareme.type === 'table' && <TableBareme bareme={bareme} onChange={onChange} />}
    </>
  );
}

function TableBareme({
  bareme,
  onChange,
}: {
  bareme: Extract<Bareme, { type: 'table' }>;
  onChange: (bareme: Bareme) => void;
}) {
  const [texte, setTexte] = useState(
    Object.entries(bareme.table)
      .map(([valeur, points]) => `${valeur} = ${points}`)
      .join('\n'),
  );
  const [invalide, setInvalide] = useState(false);

  function appliquer(brut: string) {
    setTexte(brut);
    const table: Record<string, number> = {};
    let erreur = false;

    for (const ligne of brut.split('\n').filter((l) => l.trim() !== '')) {
      const [valeur, points] = ligne.split('=').map((p) => p.trim());
      if (valeur === undefined || points === undefined || !Number.isFinite(Number(points))) {
        erreur = true;
        continue;
      }
      table[valeur] = Number(points);
    }

    setInvalide(erreur);
    if (!erreur) onChange({ ...bareme, table });
  }

  return (
    <Champ libelle="Table valeur = points" aide="Une correspondance par ligne, ex. « 5 = 5 »">
      <textarea rows={5} value={texte} onChange={(e) => appliquer(e.target.value)} />
      {invalide && <span className="message-erreur">Certaines lignes sont illisibles.</span>}
    </Champ>
  );
}
