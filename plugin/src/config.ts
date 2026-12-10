import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Config {
  url: string;
  token: string;
  dirEstado: string;
}

/** URL por defecto: la misma que declara `userConfig.url` en el manifiesto del plugin. */
export const URL_POR_DEFECTO = 'http://127.0.0.1:8787';

/** Carpeta donde el plugin guarda su estado (sesiones, registro, proyectos rechazados). */
export function dirEstado(env: NodeJS.ProcessEnv, home: string = homedir()): string {
  return env.MEMORIA_DIR_ESTADO?.trim() || env.CLAUDE_PLUGIN_DATA?.trim() || join(home, '.local', 'state', 'memoria');
}

/**
 * Configuración del plugin. Sale de las opciones que Claude Code pide al activarlo
 * (`CLAUDE_PLUGIN_OPTION_URL` y `CLAUDE_PLUGIN_OPTION_TOKEN`; el token vive en el almacén seguro
 * del sistema). `MEMORIA_URL` y `MEMORIA_TOKEN` en el entorno mandan sobre ellas (pruebas y usos
 * sin interfaz). `null` si falta el token. `home` solo se cambia en las pruebas.
 */
export function cargarConfig(env: NodeJS.ProcessEnv, home: string = homedir()): Config | null {
  const valor = (...claves: string[]): string | undefined => {
    for (const c of claves) {
      const v = env[c]?.trim();
      if (v) return v;
    }
    return undefined;
  };
  const token = valor('MEMORIA_TOKEN', 'CLAUDE_PLUGIN_OPTION_TOKEN');
  if (!token) return null;
  return {
    url: valor('MEMORIA_URL', 'CLAUDE_PLUGIN_OPTION_URL') ?? URL_POR_DEFECTO,
    token,
    dirEstado: dirEstado(env, home),
  };
}
