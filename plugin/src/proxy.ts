import { destino as urlDe } from './cliente.ts';
import type { ConfigRemota } from './config.ts';

/** Una llamada a una herramienta puede tardar más que el hook, pero no para siempre. */
const TIMEOUT_MS = 30_000;
/** El saludo tiene que acabar mucho antes de que Claude Code dé la conexión por fallida (30 s). */
const TIMEOUT_SALUDO_MS = 5_000;
/** Cada cuánto se mira si el servidor ha vuelto. */
const REINTENTO_MS = 30_000;
/** Mensajes con los que el cliente establece la conexión: nunca deben devolver un error del servidor. */
const SALUDO = new Set(['initialize', 'server/discover', 'tools/list', 'ping']);
/** Código JSON-RPC para errores propios del servidor (rango reservado -32000..-32099). */
const ERROR_SERVIDOR = -32000;
const METODO_DESCONOCIDO = -32601;

export type Id = string | number;

export interface Peticion {
  id: Id;
  method: string;
  params?: unknown;
}

export const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Peticiones (mensajes con `id` y `method`) de un mensaje JSON-RPC o de un lote. */
export function peticiones(mensaje: unknown): Peticion[] {
  const lista = Array.isArray(mensaje) ? mensaje : [mensaje];
  return lista.filter(
    (m): m is Peticion => esObjeto(m) && typeof m.method === 'string' && (typeof m.id === 'string' || typeof m.id === 'number'),
  );
}

export const fallo = (id: Id, code: number, message: string): unknown => ({ jsonrpc: '2.0', id, error: { code, message } });
export const exito = (id: Id, result: unknown): unknown => ({ jsonrpc: '2.0', id, result });

/** Mensajes JSON de una respuesta `text/event-stream`: los `data:` de cada evento. */
function mensajesDeSse(texto: string): unknown[] {
  const salida: unknown[] = [];
  for (const evento of texto.split(/\r?\n\r?\n/)) {
    const datos = evento
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (datos.trim()) salida.push(JSON.parse(datos));
  }
  return salida;
}

export interface Destino {
  cfg: ConfigRemota;
  proyecto: string;
}

export interface Proxy {
  /** Atiende un mensaje JSON-RPC del cliente y devuelve los mensajes que hay que escribirle. */
  atender(mensaje: unknown): Promise<unknown[]>;
}

export interface Opciones {
  /** Para enviar notificaciones al cliente por iniciativa del proxy. */
  notificar?: (mensaje: unknown) => void;
  /** Cada cuánto se reintenta con el servidor mientras no responde (solo se cambia en las pruebas). */
  reintentoMs?: number;
}

type Resultado = { respuestas: unknown[] } | { fallo: string; reintentable: boolean };

/**
 * Proxy MCP entre Claude Code (stdio) y el servidor de memoria (HTTP). No define herramientas:
 * reenvía cada mensaje tal cual a `/mcp` añadiendo el token de la persona y el proyecto, así que
 * las herramientas son siempre las del servidor. Sin `destino` (proyecto sin `.memoria.json` o
 * plugin sin configurar) responde él mismo y no ofrece ninguna herramienta.
 *
 * La conexión con Claude Code nunca falla aunque falle el servidor: Claude Code deja de intentar
 * conectar durante 15 minutos, en todas las sesiones, con un servidor MCP que falla al conectar.
 * Si el servidor no responde, el proxy se conecta sin herramientas, sigue reintentando y avisa a
 * Claude Code (`notifications/tools/list_changed`) cuando vuelve.
 */
export function crearProxy(destino: Destino | null, opciones: Opciones = {}): Proxy {
  if (!destino) return { atender: async (mensaje) => peticiones(mensaje).map(apagado) };

  const { cfg, proyecto } = destino;
  const { notificar, reintentoMs = REINTENTO_MS } = opciones;
  // Versión de protocolo acordada en `initialize`: el servidor la espera en las peticiones siguientes.
  let version: string | null = null;
  let reintento: NodeJS.Timeout | null = null;

  async function reenviar(mensaje: unknown, timeoutMs: number): Promise<Resultado> {
    let r: Response;
    try {
      r = await fetch(urlDe(cfg, 'mcp'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${cfg.token}`,
          'X-Memoria-Proyecto': proyecto,
          ...(version ? { 'MCP-Protocol-Version': version } : {}),
        },
        body: JSON.stringify(mensaje),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { fallo: 'no se pudo conectar con el servidor.', reintentable: true };
    }
    // Un token rechazado no se arregla reintentando: hay que cambiar las opciones del plugin.
    if (r.status === 401 || r.status === 403) return { fallo: 'el servidor rechaza el token; revisa las opciones del plugin.', reintentable: false };
    if (!r.ok) return { fallo: `el servidor respondió HTTP ${r.status}.`, reintentable: r.status >= 500 };
    if (r.status === 202) return { respuestas: [] };
    try {
      const texto = await r.text();
      if ((r.headers.get('content-type') ?? '').includes('text/event-stream')) return { respuestas: mensajesDeSse(texto) };
      if (texto.trim() === '') return { respuestas: [] };
      const json = JSON.parse(texto) as unknown;
      return { respuestas: Array.isArray(json) ? json : [json] };
    } catch {
      return { fallo: 'el servidor devolvió una respuesta que no se entiende.', reintentable: true };
    }
  }

  /** Mientras el servidor no responda, se le pregunta de vez en cuando; al volver, se avisa al cliente. */
  function vigilar(): void {
    if (reintento || !notificar) return;
    reintento = setInterval(async () => {
      const r = await reenviar({ jsonrpc: '2.0', id: 'memoria-reintento', method: 'tools/list' }, TIMEOUT_SALUDO_MS);
      if ('fallo' in r && r.reintentable) return;
      if (reintento) clearInterval(reintento);
      reintento = null;
      if ('respuestas' in r) notificar({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }, reintentoMs);
    // No debe mantener vivo el proceso cuando Claude Code cierra la conexión.
    reintento.unref();
  }

  return {
    async atender(mensaje) {
      const pendientes = peticiones(mensaje);
      const llamada = pendientes.some((p) => !SALUDO.has(p.method));
      const r = await reenviar(mensaje, llamada ? TIMEOUT_MS : TIMEOUT_SALUDO_MS);
      if ('fallo' in r) {
        if (r.reintentable) vigilar();
        // El saludo se responde como si no hubiera herramientas; solo fallan las llamadas de verdad.
        return pendientes.map((p) => (SALUDO.has(p.method) ? apagado(p) : fallo(p.id, ERROR_SERVIDOR, `Memoria compartida: ${r.fallo}`)));
      }
      if (pendientes.some((p) => p.method === 'initialize')) {
        for (const m of r.respuestas) {
          if (!esObjeto(m) || !esObjeto(m.result)) continue;
          if (typeof m.result.protocolVersion === 'string') version = m.result.protocolVersion;
          // Si el servidor cae después, al volver se avisa al cliente: tiene que saber que puede pasar.
          const capacidades = esObjeto(m.result.capabilities) ? m.result.capabilities : {};
          const herramientas = esObjeto(capacidades.tools) ? capacidades.tools : {};
          m.result.capabilities = { ...capacidades, tools: { ...herramientas, listChanged: true } };
        }
      }
      return r.respuestas;
    },
  };
}

/** Respuestas del proxy sin servidor: se conecta sin errores y no ofrece herramientas. */
export function apagado(p: Peticion): unknown {
  if (p.method === 'initialize') {
    const pedida = esObjeto(p.params) ? p.params.protocolVersion : undefined;
    return exito(p.id, {
      protocolVersion: typeof pedida === 'string' ? pedida : '2025-06-18',
      // listChanged: si el servidor vuelve, se avisa para que el cliente pida la lista otra vez.
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'memoria-compartida', version: '0' },
    });
  }
  if (p.method === 'tools/list') return exito(p.id, { tools: [] });
  if (p.method === 'ping') return exito(p.id, {});
  return fallo(p.id, METODO_DESCONOCIDO, `Método no disponible: ${p.method}`);
}
