import urlWasmParDefaut from 'sql.js/dist/sql-wasm.wasm?url';

/**
 * Adresse du binaire WebAssembly de SQLite.
 *
 * Isolée dans son propre module pour que les tests, qui injectent le moteur, n'aient jamais à
 * résoudre cette URL — elle n'a de sens que dans un navigateur.
 */
export const urlWasm = urlWasmParDefaut;
