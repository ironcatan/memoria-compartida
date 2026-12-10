// Activa la memoria compartida en un proyecto: escribe su `.memoria.json`. Lo ejecuta la skill
// `/memoria:activar`; lo que imprime es lo que lee el usuario.
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirEstado } from './config.ts';
import { ARCHIVO_MEMORIA, buscarMemoria, idDeRemoto, raizGit } from './proyecto.ts';
import { PROTOCOLO } from './protocolo.ts';
import { rechazar } from './rechazados.ts';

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
    'Las herramientas de memoria aparecen en unos segundos en las sesiones abiertas (si no, reinicia Claude Code).',
  ].join('\n');
}

/** El usuario no quiere la memoria en este proyecto: no se vuelve a sugerir. */
export async function noActivar(dir: string, estado: string): Promise<string> {
  const raiz = (await raizGit(dir)) ?? dir;
  await rechazar(estado, raiz);
  return 'Entendido: no se volverá a sugerir activar la memoria compartida en este proyecto. Si cambias de idea, ejecuta /memoria:activar.';
}

// Solo al ejecutarlo directamente (no al importarlo desde las pruebas). Con `--no`, apunta que el
// proyecto se rechaza en vez de activarlo.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // Con `--agente` (lo ejecuta el agente tras la sugerencia del hook) se añade el protocolo de memoria,
  // que esta sesión no ha recibido al empezar.
  const agente = process.argv.includes('--agente');
  (process.argv.includes('--no') ? noActivar(dir, dirEstado(process.env)) : activar(dir))
    .then((mensaje) => console.log(agente && !mensaje.startsWith('No se ha activado') ? `${mensaje}\n\n${PROTOCOLO}` : mensaje))
    .catch(() => console.log('No se pudo completar: no se pudo escribir en disco.'));
}
