import type { Config, ConfigRemota } from './config.ts';
import { abrirLocal } from './local.ts';

/** El hook corre en primer plano antes de cada prompt: no puede esperar mucho a la red. */
const TIMEOUT_MS = 3_000;

/** Entrada del índice compacto (contrato de `POST /api/contexto`). */
export interface EntradaIndice {
  id: string;
  tipo: string;
  titulo: string;
  autor: string;
  actualizada: string;
}

export interface Contexto {
  notas: EntradaIndice[];
  /** Última nota creada por el autor del token en el proyecto, o null. */
  ultimaEscritura: string | null;
  /** Versión del plugin que recomienda el servidor (null en modo local o si no la dice). */
  versionPlugin: string | null;
}

/** El servidor respondió, pero no con 2xx. Solo lleva el código HTTP (nunca la URL, el token ni el cuerpo). */
export class ErrorHttp extends Error {
  readonly estado: number;
  constructor(estado: number) {
    super(`El servidor respondió HTTP ${estado}`);
    this.name = 'ErrorHttp';
    this.estado = estado;
  }
}

/** URL de `ruta` (relativa) en el servidor de memoria. */
export function destino(cfg: ConfigRemota, ruta: string): URL {
  return new URL(ruta, cfg.url.endsWith('/') ? cfg.url : `${cfg.url}/`);
}

const esEntrada = (n: unknown): n is EntradaIndice =>
  !!n &&
  typeof n === 'object' &&
  ['id', 'tipo', 'titulo', 'autor', 'actualizada'].every((k) => typeof (n as Record<string, unknown>)[k] === 'string');

/**
 * Índice compacto del proyecto (hasta `limite` notas, sin cuerpos) y la última escritura del
 * autor. Al servidor solo llegan el proyecto y el límite. Lanza `ErrorHttp` si la respuesta no
 * es 2xx. En modo local se lee directamente de la base.
 */
export async function pedirContexto(cfg: Config, proyecto: string, limite: number): Promise<Contexto> {
  if (cfg.modo === 'local') {
    const db = abrirLocal(cfg);
    try {
      return {
        notas: db.listar(proyecto, limite).map(({ id, tipo, titulo, autor, actualizada }) => ({ id, tipo, titulo, autor, actualizada })),
        ultimaEscritura: db.ultimaEscritura(proyecto, cfg.autor),
        versionPlugin: null,
      };
    } finally {
      db.cerrar();
    }
  }
  const r = await fetch(destino(cfg, 'api/contexto'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify({ proyecto, limite }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new ErrorHttp(r.status);
  const json = (await r.json()) as { notas?: unknown; ultimaEscritura?: unknown; versionPlugin?: unknown };
  return {
    notas: Array.isArray(json.notas) ? json.notas.filter(esEntrada) : [],
    ultimaEscritura: typeof json.ultimaEscritura === 'string' ? json.ultimaEscritura : null,
    versionPlugin: typeof json.versionPlugin === 'string' ? json.versionPlugin : null,
  };
}
