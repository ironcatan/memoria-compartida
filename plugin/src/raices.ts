// Raíces de palabras para la búsqueda: «notas»/«nota», «configuración»/«configurar»/«configurado» dan la misma.
// Es un reductor ligero y conservador para español (y no rompe el inglés técnico): quita plural y una terminación
// verbal o derivativa, y nunca deja menos de 4 letras de raíz para no mezclar palabras que no tienen que ver.
// No es un lematizador: las formas irregulares («desplegar»/«despliegue») no se unen.
// Se aplica igual al indexar y al consultar, así que cualquier cambio aquí exige reconstruir el índice
// (subir VERSION_BUSQUEDA en db.ts).

const MIN_RAIZ = 4;

// De la más larga a la más corta: gana la primera que encaje.
const SUFIJOS = [
  'amiento', 'imiento', 'acion', 'icion', 'ucion', 'mente', 'idad',
  'ando', 'iendo', 'ador', 'ado', 'ido', 'ada', 'ida', 'amos', 'emos', 'imos', 'aba',
  'ar', 'er', 'ir', 'an', 'en',
].sort((a, b) => b.length - a.length);

/** Raíz de una palabra ya en minúsculas y sin acentos. Las que llevan cifras o tienen menos de 4 letras no cambian. */
export function raiz(palabra: string): string {
  let p = palabra;
  if (p.length < 4 || /\d/.test(p)) return p;
  // Plural (las formas verbales en -mos, «configuramos», no son plurales).
  if (p.endsWith('mos')) { /* se trata abajo como terminación verbal */ }
  else if (p.endsWith('es') && p.length - 2 >= MIN_RAIZ) p = p.slice(0, -2);
  else if (p.endsWith('s') && p.length - 1 >= 3) p = p.slice(0, -1);
  // Terminación verbal o derivativa, o vocal final.
  for (const s of SUFIJOS) if (p.endsWith(s) && p.length - s.length >= MIN_RAIZ) return p.slice(0, -s.length);
  if (/[aeo]$/.test(p) && p.length - 1 >= MIN_RAIZ) return p.slice(0, -1);
  return p;
}

/**
 * Texto -> sus palabras en minúsculas, sin acentos y reducidas a su raíz, separadas por un espacio.
 * Las palabras son secuencias de letras y cifras, igual que las parte el índice de SQLite.
 */
export function raices(texto: string): string {
  const limpio = texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
  return (limpio.match(/[\p{L}\p{N}]+/gu) ?? []).map(raiz).join(' ');
}
