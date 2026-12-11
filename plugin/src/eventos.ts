import { ErrorHttp, pedirContexto } from './cliente.ts';
import type { Config } from './config.ts';
import { describirError, registrar } from './log.ts';
import { fileURLToPath } from 'node:url';
import { buscarMemoria, idDeRemoto, raizGit } from './proyecto.ts';
import { AVISO_GUARDAR, contextoInicio, sugerirActivar } from './protocolo.ts';
import { estaRechazado } from './rechazados.ts';
import { VERSION_PLUGIN, esAnterior } from './version.ts';
import { ENTRE_AVISOS_MS, guardarSesion, leerSesion, limpiarSesionesViejas, momentoDeAviso, puedeAvisar } from './sesion.ts';

export type Evento = 'SessionStart' | 'UserPromptSubmit';

export interface EntradaHook {
  session_id: string;
  cwd: string;
  hook_event_name: Evento;
}

/** Notas recientes que se enseñan al empezar la sesión (solo títulos). */
const NOTAS_INDICE = 20;

const contexto = (evento: Evento, texto: string): Record<string, unknown> => ({
  hookSpecificOutput: { hookEventName: evento, additionalContext: texto },
});

/** Aviso que Claude Code enseña al usuario (no entra en el contexto del agente). */
const aviso = (texto: string): Record<string, unknown> => ({ systemMessage: `Memoria compartida: ${texto}` });

const AVISO_ACTUALIZAR = (nueva: string): string =>
  `hay una versión nueva del plugin (${nueva}; tienes la ${VERSION_PLUGIN}). Actualiza con «claude plugin marketplace update memoria-compartida» y «claude plugin update memoria@memoria-compartida», y reinicia Claude Code.`;

const SIN_CONFIGURAR =
  'este proyecto la usa y hay un servidor configurado, pero falta tu token. Configúralo con /plugin (opciones de «memoria») y reinicia la sesión; para guardar las notas solo en tu equipo, deja la URL vacía.';

/** Dónde está la memoria, para los avisos. Del servidor solo el host: la URL completa podría llevar credenciales. */
function donde(cfg: Config): string {
  if (cfg.modo === 'local') return 'la memoria local';
  try {
    return `el servidor ${new URL(cfg.url).host}`;
  } catch {
    return 'el servidor (la URL configurada no es válida)';
  }
}

const SCRIPT_ACTIVAR = fileURLToPath(new URL('./activar.ts', import.meta.url));

/**
 * Proyecto sin `.memoria.json`: si es un repositorio con remoto `origin` y el usuario no lo ha
 * rechazado antes, pide al agente que le pregunte si quiere activar la memoria. Nunca escribe nada.
 */
async function sugerencia(cwd: string, cfg: Config): Promise<string | null> {
  const raiz = await raizGit(cwd);
  if (!raiz || (await estaRechazado(cfg.dirEstado, raiz))) return null;
  const id = await idDeRemoto(raiz);
  if (!id) return null;
  // El estado va explícito: el Bash del agente no tiene las variables del hook.
  const comando = `MEMORIA_DIR_ESTADO=${JSON.stringify(cfg.dirEstado)} node ${JSON.stringify(SCRIPT_ACTIVAR)}`;
  return JSON.stringify(contexto('SessionStart', sugerirActivar(id, comando)));
}

/**
 * Atiende un evento del hook y devuelve el JSON que se escribe en stdout (contexto para el
 * agente o aviso para el usuario), o null si no hay nada que decir. Sin `.memoria.json` el
 * proyecto no usa la memoria: ni disco ni red, solo (al empezar) la sugerencia de activarla. Los fallos de red o de disco se
 * registran y se tragan: el hook nunca debe frenar a Claude Code.
 */
export async function atender(entrada: EntradaHook, cfg: Config | null, ahora: number = Date.now()): Promise<string | null> {
  const { session_id: sesion, cwd, hook_event_name: evento } = entrada;
  const memoria = await buscarMemoria(cwd);
  if (!memoria) return evento === 'SessionStart' && cfg ? sugerencia(cwd, cfg) : null;
  const { proyecto } = memoria;
  if (!proyecto || !cfg) {
    // Mal instalado: se dice una vez por sesión, al usuario, y no se gasta contexto del agente.
    if (evento !== 'SessionStart') return null;
    return JSON.stringify(aviso(proyecto ? SIN_CONFIGURAR : `${memoria.ruta} no es válido: debe ser {"proyecto": "host/ruta"}.`));
  }
  const estado = await leerSesion(cfg.dirEstado, sesion);

  if (evento === 'SessionStart') {
    // También llega tras compactar: entonces se conserva el inicio original de la sesión.
    if (!estado) {
      await guardarSesion(cfg.dirEstado, sesion, { inicio: ahora }).catch(() => {});
      await limpiarSesionesViejas(cfg.dirEstado, ahora);
    }
    try {
      const { notas, versionPlugin } = await pedirContexto(cfg, proyecto, NOTAS_INDICE);
      const salida = contexto(evento, contextoInicio(notas));
      // El servidor recomienda una versión más nueva: se avisa al usuario (no al agente) con cómo actualizar.
      if (versionPlugin && esAnterior(VERSION_PLUGIN, versionPlugin)) Object.assign(salida, aviso(AVISO_ACTUALIZAR(versionPlugin)));
      return JSON.stringify(salida);
    } catch (e) {
      await registrar(cfg.dirEstado, evento, sesion, 'error', describirError(e));
      // Con el token rechazado las herramientas tampoco van a funcionar: sobra el protocolo.
      if (e instanceof ErrorHttp && (e.estado === 401 || e.estado === 403)) {
        return JSON.stringify(aviso(`${donde(cfg)} rechaza tu token. Revísalo en /plugin (opciones de «memoria»).`));
      }
      const motivo = e instanceof ErrorHttp ? `respondió HTTP ${e.estado}` : cfg.modo === 'local' ? 'no se pudo abrir' : 'no responde';
      return JSON.stringify({ ...aviso(`${donde(cfg)} ${motivo}.`), ...contexto(evento, contextoInicio(null)) });
    }
  }

  // UserPromptSubmit: una sesión que empezó antes de instalar el plugin solo apunta su inicio.
  if (!estado) {
    await guardarSesion(cfg.dirEstado, sesion, { inicio: ahora }).catch(() => {});
    return null;
  }
  // Lo barato primero: sin red mientras no toque avisar.
  if (!puedeAvisar(estado, ahora)) return null;
  let ultimaEscritura: string | null;
  try {
    ultimaEscritura = (await pedirContexto(cfg, proyecto, 1)).ultimaEscritura;
  } catch (e) {
    // Con el servidor caído no se reintenta en cada prompt: se vuelve a mirar más tarde.
    await guardarSesion(cfg.dirEstado, sesion, { ...estado, siguiente: ahora + ENTRE_AVISOS_MS }).catch(() => {});
    await registrar(cfg.dirEstado, evento, sesion, 'error', describirError(e));
    return null;
  }
  const momento = momentoDeAviso(estado, ultimaEscritura);
  if (ahora < momento) {
    // Ha guardado hace poco: no se pregunta otra vez hasta que pueda tocar avisar.
    await guardarSesion(cfg.dirEstado, sesion, { ...estado, siguiente: momento }).catch(() => {});
    return null;
  }
  await guardarSesion(cfg.dirEstado, sesion, { ...estado, ultimoAviso: ahora, siguiente: ahora + ENTRE_AVISOS_MS }).catch(() => {});
  return JSON.stringify(contexto(evento, AVISO_GUARDAR));
}
