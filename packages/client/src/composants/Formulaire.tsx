import type { ReactNode } from 'react';

/**
 * Briques de formulaire communes aux écrans d'administration.
 * Cibles tactiles larges et libellés explicites : les mêmes écrans servent au navigateur et,
 * ponctuellement, à un téléphone au bord du pas de tir.
 */

export function Champ({
  libelle,
  aide,
  children,
}: {
  libelle: string;
  aide?: string;
  children: ReactNode;
}) {
  return (
    <label className="champ">
      {libelle}
      {children}
      {aide && <span className="aide">{aide}</span>}
    </label>
  );
}

export function ChampTexte({
  libelle,
  valeur,
  onChange,
  aide,
  type = 'text',
  requis = false,
  placeholder,
}: {
  libelle: string;
  valeur: string;
  onChange: (valeur: string) => void;
  aide?: string;
  type?: 'text' | 'date' | 'number' | 'datetime-local';
  requis?: boolean;
  placeholder?: string;
}) {
  return (
    <Champ libelle={libelle} aide={aide}>
      <input
        type={type}
        value={valeur}
        required={requis}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Champ>
  );
}

export function ChampNombre({
  libelle,
  valeur,
  onChange,
  aide,
  min,
  max,
  pas,
  requis = false,
}: {
  libelle: string;
  valeur: number | null;
  onChange: (valeur: number | null) => void;
  aide?: string;
  min?: number;
  max?: number;
  pas?: number;
  requis?: boolean;
}) {
  return (
    <Champ libelle={libelle} aide={aide}>
      <input
        type="number"
        value={valeur ?? ''}
        min={min}
        max={max}
        step={pas}
        required={requis}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
    </Champ>
  );
}

export function ChampSelection<T extends string | number>({
  libelle,
  valeur,
  options,
  onChange,
  aide,
  vide,
}: {
  libelle: string;
  valeur: T | null;
  options: Array<{ valeur: T; libelle: string }>;
  onChange: (valeur: T) => void;
  aide?: string;
  /** Libellé d'une option vide en tête de liste. */
  vide?: string;
}) {
  return (
    <Champ libelle={libelle} aide={aide}>
      <select
        value={valeur ?? ''}
        onChange={(e) => {
          const brut = e.target.value;
          const premier = options[0]?.valeur;
          onChange((typeof premier === 'number' ? Number(brut) : brut) as T);
        }}
      >
        {vide && <option value="">{vide}</option>}
        {options.map((option) => (
          <option key={String(option.valeur)} value={option.valeur}>
            {option.libelle}
          </option>
        ))}
      </select>
    </Champ>
  );
}

/** Sélection multiple ordonnée : l'ordre des clics est conservé (enchaînement de types de série). */
export function ChampSelectionMultiple<T extends string | number>({
  libelle,
  valeurs,
  options,
  onChange,
  aide,
  ordonne = false,
}: {
  libelle: string;
  valeurs: T[];
  options: Array<{ valeur: T; libelle: string }>;
  onChange: (valeurs: T[]) => void;
  aide?: string;
  ordonne?: boolean;
}) {
  function basculer(valeur: T) {
    onChange(valeurs.includes(valeur) ? valeurs.filter((v) => v !== valeur) : [...valeurs, valeur]);
  }

  return (
    <div className="champ">
      {libelle}
      <ul className="cases">
        {options.map((option) => {
          const rang = valeurs.indexOf(option.valeur);
          return (
            <li key={String(option.valeur)}>
              <button
                type="button"
                className={rang >= 0 ? 'case cochee' : 'case'}
                onClick={() => basculer(option.valeur)}
              >
                {ordonne && rang >= 0 && <span className="rang">{rang + 1}</span>}
                {option.libelle}
              </button>
            </li>
          );
        })}
      </ul>
      {aide && <span className="aide">{aide}</span>}
    </div>
  );
}

export function BarreActions({ children }: { children: ReactNode }) {
  return <div className="actions">{children}</div>;
}

export function MessageErreur({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="message-erreur" role="alert">
      {message}
    </p>
  );
}
