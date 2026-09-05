import type { ModeImport } from '@tirscore/shared';
import { useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client.js';
import { messageDErreur } from '../hooks/useChargement.js';
import { BarreActions, MessageErreur } from './Formulaire.js';
import { Carte } from './Page.js';

/**
 * Échange de configuration par fichier JSON.
 *
 * Même geste pour les disciplines et pour les stands : on exporte un fichier, on en relit un.
 * L'import passe toujours par un **aperçu** — comme la suppression passe par son décompte : on
 * annonce ce qui va se produire avant de l'écrire.
 */

export interface Rapport {
  apercu: boolean;
  mode: ModeImport;
}

export function ImportExport<R extends Rapport>({
  sujet,
  titre,
  exporter,
  importer,
  resume,
  onImporte,
}: {
  /** Sert au nom du fichier : `tirscore-<sujet>-2026-08-01.json`. Sans espace. */
  sujet: string;
  /** Libellé affiché, quand le document couvre plus que son nom de fichier ne le dit. */
  titre?: string;
  exporter: () => Promise<unknown>;
  importer: (document: unknown, mode: ModeImport, apercu: boolean) => Promise<R>;
  /** Rend le compte rendu propre à ce sujet. */
  resume: (rapport: R) => ReactNode;
  onImporte: () => void;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [document, setDocument] = useState<unknown>(null);
  const [nomFichier, setNomFichier] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeImport>('ajouter');
  const [rapport, setRapport] = useState<R | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const champFichier = useRef<HTMLInputElement>(null);

  async function telecharger() {
    setErreur(null);
    try {
      const contenu = await exporter();
      const lien = window.document.createElement('a');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(contenu, null, 2)], { type: 'application/json' }),
      );
      lien.href = url;
      lien.download = `tirscore-${sujet}-${new Date().toISOString().slice(0, 10)}.json`;
      lien.click();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    }
  }

  async function choisirFichier(fichier: File) {
    setErreur(null);
    setRapport(null);
    setNomFichier(fichier.name);
    try {
      const lu: unknown = JSON.parse(await fichier.text());
      setDocument(lu);
      await calculerApercu(lu, mode);
    } catch (e: unknown) {
      setDocument(null);
      setErreur(
        e instanceof SyntaxError ? 'Ce fichier n’est pas du JSON lisible.' : messageDErreur(e),
      );
    }
  }

  async function calculerApercu(lu: unknown, modeVise: ModeImport) {
    setEnCours(true);
    setErreur(null);
    try {
      setRapport(await importer(lu, modeVise, true));
    } catch (e: unknown) {
      setRapport(null);
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  async function appliquer() {
    if (document === null) return;
    setEnCours(true);
    setErreur(null);
    try {
      setRapport(await importer(document, mode, false));
      onImporte();
    } catch (e: unknown) {
      setErreur(messageDErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  function fermer() {
    setOuvert(false);
    setDocument(null);
    setNomFichier(null);
    setRapport(null);
    setErreur(null);
    if (champFichier.current) champFichier.current.value = '';
  }

  if (!ouvert) {
    return (
      <>
        <button type="button" onClick={() => void telecharger()}>
          Exporter
        </button>
        <button type="button" onClick={() => setOuvert(true)}>
          Importer
        </button>
        <MessageErreur message={erreur} />
      </>
    );
  }

  return (
    <Carte titre={`Importer ${titre ?? sujet}`}>
      <label className="champ">
        Fichier JSON
        <input
          ref={champFichier}
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            const fichier = e.target.files?.[0];
            if (fichier) void choisirFichier(fichier);
          }}
        />
        {nomFichier && <span className="aide">{nomFichier}</span>}
      </label>

      <fieldset className="modes">
        <legend>Que faire des entrées déjà présentes ?</legend>
        {(
          [
            ['ajouter', 'Les laisser telles quelles', 'N’ajoute que ce qui manque.'],
            [
              'remplacer',
              'Les mettre à jour',
              'Modifier un barème change les scores déjà enregistrés : ils se recalculent depuis les coups.',
            ],
          ] as const
        ).map(([valeur, titre, aide]) => (
          <label key={valeur} className={mode === valeur ? 'mode actif' : 'mode'}>
            <input
              type="radio"
              name="mode-import"
              checked={mode === valeur}
              onChange={() => {
                setMode(valeur);
                if (document !== null) void calculerApercu(document, valeur);
              }}
            />
            <span>
              <strong>{titre}</strong>
              <span className="aide">{aide}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <MessageErreur message={erreur} />

      {rapport && (
        <div className={rapport.apercu ? 'apercu' : 'apercu applique'}>
          <p>
            <strong>{rapport.apercu ? 'Ce que l’import ferait' : 'Import effectué'}</strong>
          </p>
          {resume(rapport)}
        </div>
      )}

      <BarreActions>
        <button
          type="button"
          className="principal"
          disabled={enCours || document === null || rapport === null || !rapport.apercu}
          onClick={() => void appliquer()}
        >
          {enCours ? 'Import…' : 'Appliquer'}
        </button>
        <button type="button" onClick={fermer}>
          Fermer
        </button>
      </BarreActions>
    </Carte>
  );
}

/**
 * Échange des tireurs et de leurs clubs — un seul document, puisqu'un tireur sans son club n'a
 * pas de sens. Proposé depuis les deux écrans, qui agissent donc sur le même fichier.
 */
export function EchangeTireurs({ onImporte }: { onImporte: () => void }) {
  return (
    <ImportExport
      sujet="tireurs"
      titre="les tireurs et leurs clubs"
      exporter={() => api.echange.exporterTireurs()}
      importer={(document, mode, apercu) => api.echange.importerTireurs(document, mode, apercu)}
      resume={(rapport) => (
        <>
          <ResumeBilan titre="Clubs" bilan={rapport.clubs} />
          <ResumeBilan titre="Tireurs" bilan={rapport.tireurs} />
        </>
      )}
      onImporte={onImporte}
    />
  );
}

/** Compte rendu commun : ce qui a été créé, mis à jour, laissé de côté. */
export function ResumeBilan({
  titre,
  bilan,
}: {
  titre: string;
  bilan: { crees: string[]; misAJour: string[]; ignores: string[] };
}) {
  const lignes: Array<[string, string[]]> = [
    ['créé', bilan.crees],
    ['mis à jour', bilan.misAJour],
    ['inchangé', bilan.ignores],
  ];
  const utiles = lignes.filter(([, noms]) => noms.length > 0);

  return (
    <p className="bilan">
      <span className="bilan-titre">{titre}</span>
      {utiles.length === 0 ? (
        <span className="sourdine"> rien à faire</span>
      ) : (
        utiles.map(([libelle, noms]) => (
          <span key={libelle} className="bilan-part" title={noms.join(', ')}>
            <strong>{noms.length}</strong> {libelle}
            {noms.length > 1 ? 's' : ''}
          </span>
        ))
      )}
    </p>
  );
}

/**
 * Ce qu'un import de stands retirerait — le seul endroit où un import **efface** quelque chose.
 *
 * Partagé entre l'import de stands seuls et celui d'une compétition, qui porte tout le catalogue
 * des stands et peut donc réduire un stand que la compétition ne touche même pas. Rien n'est
 * affiché quand il n'y a rien à perdre : une série vierge n'a rien à annoncer.
 */
export function AvertissementPostes({
  rapport,
}: {
  rapport: { postesSupprimes: number; engagementsSupprimes: number };
}) {
  if (rapport.postesSupprimes === 0) return null;

  return (
    <p className="avertissement">
      <strong>{rapport.postesSupprimes}</strong> poste(s) seraient supprimés
      {rapport.engagementsSupprimes > 0 && (
        <>
          , emportant <strong>{rapport.engagementsSupprimes}</strong> engagement(s) et leurs coups
        </>
      )}
      .
    </p>
  );
}
