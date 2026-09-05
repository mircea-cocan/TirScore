import { describe, expect, it } from 'vitest';
import { scoringConfigSchema } from './config.js';

/**
 * Les `scoring_config` sont du JSON stocké en base et recopié dans les documents d'échange : ils
 * survivent aux versions de l'application. Un fichier exporté l'an dernier doit rester importable.
 */
describe('scoring_config — relecture des configurations antérieures', () => {
  const base = {
    valeurs: { type: 'intervalle', min: 0, max: 10, pas: 1 },
    bareme: { type: 'identite' },
    seuilDix: 10,
    tempsRequis: false,
  };

  it('traduit un ancien seuil de mouche en règle déduite, sans changer le comportement', () => {
    const config = scoringConfigSchema.parse({ ...base, seuilMouche: 10.9 });

    expect(config.mouche).toEqual({ type: 'deduite', seuil: 10.9 });
    expect(config).not.toHaveProperty('seuilMouche');
  });

  it('traduit un seuil absent en « pas de mouche »', () => {
    expect(scoringConfigSchema.parse({ ...base, seuilMouche: null }).mouche).toEqual({
      type: 'aucune',
    });
  });

  it('laisse la règle explicite prendre le pas sur le champ hérité', () => {
    const config = scoringConfigSchema.parse({
      ...base,
      seuilMouche: 10,
      mouche: { type: 'saisie', valeurMinimale: 10 },
    });

    expect(config.mouche).toEqual({ type: 'saisie', valeurMinimale: 10 });
  });

  it('accepte une configuration écrite sans aucune mention de mouche', () => {
    expect(scoringConfigSchema.parse(base).mouche).toEqual({ type: 'aucune' });
  });
});
