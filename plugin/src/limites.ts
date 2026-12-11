// Límites del contrato de las notas: los usa el modo local del plugin y el servidor (que los
// envuelve en esquemas zod). Sin dependencias: el plugin se instala sin node_modules.
export const MAX_TITULO = 200;
export const MAX_CUERPO = 4000;
export const MAX_SESION = 200;
export const MAX_MODELO = 100;
export const MAX_OPERACIONES = 50;
export const MAX_CONSULTA = 1000;
/** Términos de una búsqueda: los mismos topes que aplica la base al sanear la consulta. */
export const MAX_TERMINOS = 64;
export const MAX_TERMINO = 50;
/** Notas que puede pedir como mucho una búsqueda o un listado. */
export const MAX_LIMITE = 50;
export const MAX_ID = 200;

export const TIPOS = ['decision', 'correccion', 'convencion', 'bug', 'referencia'] as const;
