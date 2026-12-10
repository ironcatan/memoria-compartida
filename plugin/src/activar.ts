// Activa la memoria compartida en un proyecto: escribe su `.memoria.json`. Lo ejecuta la skill
// `/memoria:activar`; lo que imprime es lo que lee el usuario.
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCHIVO_MEMORIA, buscarMemoria, idDeRemoto, raizGit } from './proyecto.ts';

/**
 * Crea `.memoria.json` en la raíz del repositorio de `dir` (o en `dir` si no es un repositorio)
 * con el id que sale del remoto `origin`. No pisa un archivo que ya exista. Devuelve el mensaje
 * para el usuario.
 */
export async function activar(dir: string): Promise<string> {
  const actual = await buscarMemoria(dir);
  if (actual?.proyecto) return `La memoria compartida ya estaba activada en este proyecto: «${actual.proyecto}» (${actual.ruta}).`;
  if (actual) return `${actual.ruta} existe pero no es válido. Corrígelo a mano: debe ser {"proyecto": "host/ruta"}.`;

  const raiz = (await raizGit(dir)) ?? dir;
  const ruta = join(raiz, ARCHIVO_MEMORIA);
  const id = await idDeRemoto(raiz);
  if (!id) {
    return [
      'No se ha activado: este proyecto no tiene un remoto git «origin» del que sacar su identificador.',
      `Crea a mano ${ruta} con un identificador que comparta todo el equipo, por ejemplo:`,
      '{ "proyecto": "git.empresa.com/equipo/app" }',
    ].join('\n');
  }
  await writeFile(ruta, `${JSON.stringify({ proyecto: id }, null, 2)}\n`, { flag: 'wx' });
  return [
    `Memoria compartida activada: proyecto «${id}».`,
    `Se ha creado ${ruta}. Súbelo al repositorio para que la use todo el equipo.`,
    'Reinicia Claude Code en este proyecto para que aparezcan las herramientas de memoria.',
  ].join('\n');
}

// Solo al ejecutarlo directamente (no al importarlo desde las pruebas).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  activar(process.env.CLAUDE_PROJECT_DIR || process.cwd())
    .then((mensaje) => console.log(mensaje))
    .catch(() => console.log('No se pudo activar la memoria compartida: no se pudo escribir .memoria.json.'));
}
