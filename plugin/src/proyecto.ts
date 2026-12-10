import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

// El servidor recorta el proyecto a 200 caracteres: un id más largo no sería estable.
const MAX_ID = 200;
const TIEMPO_LIMITE_GIT_MS = 5000;

const ESQUEMA = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i;
const SCP = /^(?:[^@\s/]+@)?([^:/\s]+):(?!\/\/)(.+)$/;
const HOST_VALIDO = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

function limpiarRuta(ruta: string): string {
  let r = ruta.replace(/^\/+/, '').replace(/\/+$/, '');
  r = r.replace(/\.git$/, '').replace(/\/+$/, '');
  return r;
}

/**
 * Convierte la URL de un remoto git en `host/ruta` (minúsculas, sin credenciales,
 * puerto, `.git` ni barras finales). Devuelve `null` si no es reconocible o si el
 * resultado superaría el tope de 200 caracteres del servidor.
 */
export function normalizarRemoto(url: string): string | null {
  const texto = url.trim();
  if (texto === '') return null;

  let host: string;
  let ruta: string;

  const esquema = ESQUEMA.exec(texto);
  if (esquema) {
    if (esquema[1].toLowerCase() === 'file') return null;
    const resto = esquema[2];
    const barra = resto.indexOf('/');
    const autoridad = barra === -1 ? resto : resto.slice(0, barra);
    ruta = barra === -1 ? '' : resto.slice(barra);
    host = autoridad.slice(autoridad.lastIndexOf('@') + 1).replace(/:\d*$/, '');
  } else {
    const scp = SCP.exec(texto);
    if (!scp) return null;
    host = scp[1];
    ruta = scp[2];
    if (host.length < 2 || ruta.includes('\\')) return null; // descarta «C:\ruta»
  }

  host = host.toLowerCase();
  ruta = limpiarRuta(ruta).toLowerCase();
  if (!HOST_VALIDO.test(host) || ruta === '' || /\s/.test(ruta)) return null;

  const id = `${host}/${ruta}`;
  return id.length > MAX_ID ? null : id;
}

/** Ejecuta git con tiempo límite; la salida recortada, o null si falla. */
function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolver) => {
    try {
      execFile(
        'git',
        ['-C', cwd, ...args],
        { timeout: TIEMPO_LIMITE_GIT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
        (error, salida) => resolver(error ? null : String(salida).trim()),
      );
    } catch {
      resolver(null);
    }
  });
}

/**
 * Normaliza un id de proyecto igual que el servidor (`server/src/proyecto.ts`): recorte y
 * minúsculas, entre 1 y 200 caracteres. null si no es válido.
 */
export function normalizarId(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const id = valor.trim().toLowerCase();
  return id.length >= 1 && id.length <= MAX_ID ? id : null;
}

/** Archivo que activa la memoria en un proyecto: `{ "proyecto": "host/ruta" }`. */
export const ARCHIVO_MEMORIA = '.memoria.json';

export interface MemoriaDeProyecto {
  /** Ruta del `.memoria.json` encontrado. */
  ruta: string;
  /** Id del proyecto, o null si el archivo no es válido. */
  proyecto: string | null;
}

/**
 * Busca el `.memoria.json` del proyecto: en `dir` o en la carpeta superior más cercana que lo
 * tenga. Ese archivo es lo que activa la memoria (sin él, el plugin no hace nada en el proyecto)
 * y fija su id para todo el equipo, sea cual sea el remoto de cada clon. Sin git ni red: se
 * consulta antes de cada prompt. `null` si no hay archivo.
 */
export async function buscarMemoria(dir: string): Promise<MemoriaDeProyecto | null> {
  let actual = resolve(dir);
  for (;;) {
    const ruta = join(actual, ARCHIVO_MEMORIA);
    let texto: string | null = null;
    try {
      texto = await readFile(ruta, 'utf8');
    } catch {
      // No está aquí (o no se puede leer): se sigue hacia arriba.
    }
    if (texto !== null) {
      try {
        return { ruta, proyecto: normalizarId((JSON.parse(texto) as { proyecto?: unknown } | null)?.proyecto) };
      } catch {
        return { ruta, proyecto: null };
      }
    }
    const padre = dirname(actual);
    if (padre === actual) return null;
    actual = padre;
  }
}

/** Raíz del repositorio git de `dir`, o null si no es un repositorio. */
export function raizGit(dir: string): Promise<string | null> {
  return git(dir, ['rev-parse', '--show-toplevel']);
}

/** Id que sale del remoto `origin` de `dir` (`host/ruta`), o null si no hay remoto reconocible. */
export async function idDeRemoto(dir: string): Promise<string | null> {
  const remoto = await git(dir, ['remote', 'get-url', 'origin']);
  return remoto ? normalizarRemoto(remoto) : null;
}
