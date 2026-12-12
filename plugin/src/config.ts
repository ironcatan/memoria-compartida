import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

/** Memoria en el servidor del equipo. */
export interface ConfigRemota {
  modo: 'remoto';
  url: string;
  token: string;
  dirEstado: string;
}

/** Memoria solo en este equipo: un archivo SQLite que el propio plugin abre, sin servidor ni token. */
export interface ConfigLocal {
  modo: 'local';
  /** Ruta de la base. */
  db: string;
  /** Autor con el que se firman las notas. */
  autor: string;
  dirEstado: string;
}

export type Config = ConfigRemota | ConfigLocal;

/** URL por defecto: la misma que declara `userConfig.url` en el manifiesto del plugin. */
export const URL_POR_DEFECTO = 'http://127.0.0.1:8787';

/** `http:` solo se admite hacia la propia máquina: el token viaja en una cabecera Bearer. */
export function urlSegura(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Valor de una variable; vacía o sin sustituir (`${user_config.x}` si la opción no existe) cuenta como ausente. */
function leer(env: NodeJS.ProcessEnv, ...claves: string[]): string | undefined {
  for (const c of claves) {
    const v = env[c]?.trim();
    if (v && !v.startsWith('${')) return v;
  }
  return undefined;
}

/** Carpeta donde el plugin guarda su estado (sesiones, registro, proyectos rechazados). */
export function dirEstado(env: NodeJS.ProcessEnv, home: string = homedir()): string {
  return leer(env, 'MEMORIA_DIR_ESTADO', 'CLAUDE_PLUGIN_DATA') ?? join(home, '.local', 'state', 'memoria');
}

/**
 * Base del modo local. Fuera de la carpeta de datos del plugin a propósito: esa se borra al
 * desinstalarlo, y el hook y el servidor MCP tienen que dar con la misma ruta. No es
 * `~/.local/share/memoria`: la instalación manual antigua dejaba ahí un enlace al código.
 */
export function rutaDbLocal(env: NodeJS.ProcessEnv, home: string = homedir()): string {
  return leer(env, 'MEMORIA_DB') ?? join(home, '.local', 'share', 'memoria-compartida', 'memoria.db');
}

/** Nombre de la persona en este equipo, para firmar las notas locales. */
function autorLocal(env: NodeJS.ProcessEnv): string {
  let nombre = leer(env, 'MEMORIA_AUTOR');
  if (!nombre) {
    try {
      nombre = userInfo().username;
    } catch {
      nombre = undefined;
    }
  }
  const limpio = (nombre ?? '').replace(/[^\p{L}\p{N}._-]+/gu, '').slice(0, 50);
  return limpio || 'local';
}

/**
 * Configuración del plugin. Sale de las opciones que Claude Code pide al activarlo
 * (`CLAUDE_PLUGIN_OPTION_URL` y `CLAUDE_PLUGIN_OPTION_TOKEN`; el token vive en el almacén seguro
 * del sistema). `MEMORIA_URL` y `MEMORIA_TOKEN` en el entorno mandan sobre ellas (pruebas y usos
 * sin interfaz). Con token, la memoria está en el servidor; sin token y sin URL propia (vacía o
 * la de por defecto), en una base local. `null` si hay una URL propia pero falta el token.
 * `home` solo se cambia en las pruebas.
 */
export function cargarConfig(env: NodeJS.ProcessEnv, home: string = homedir()): Config | null {
  const estado = dirEstado(env, home);
  const url = leer(env, 'MEMORIA_URL', 'CLAUDE_PLUGIN_OPTION_URL');
  const token = leer(env, 'MEMORIA_TOKEN', 'CLAUDE_PLUGIN_OPTION_TOKEN');
  if (token) {
    const destino = url ?? URL_POR_DEFECTO;
    if (!urlSegura(destino)) {
      process.stderr.write('memoria: la URL del servidor debe ser https:// (http:// solo vale para localhost); no se envía el token.\n');
      return null;
    }
    return { modo: 'remoto', url: destino, token, dirEstado: estado };
  }
  if (url && url.replace(/\/+$/, '') !== URL_POR_DEFECTO) return null;
  return { modo: 'local', db: rutaDbLocal(env, home), autor: autorLocal(env), dirEstado: estado };
}
