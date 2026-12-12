// Versión de este plugin. Debe coincidir con `.claude-plugin/plugin.json` (lo comprueba version.test.ts): el
// manifiesto no viaja en la imagen del servidor, que solo copia `plugin/src`, y el servidor la usa como versión
// recomendada por defecto.
export const VERSION_PLUGIN = '0.7.1';

/** Partes numéricas de «X.Y.Z», o null si no tiene ese formato. */
function partes(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** ¿`instalada` es anterior a `recomendada`? Si alguna no es «X.Y.Z», no se avisa. */
export function esAnterior(instalada: string, recomendada: string): boolean {
  const a = partes(instalada);
  const b = partes(recomendada);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
