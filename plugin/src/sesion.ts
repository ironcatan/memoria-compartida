import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Estado local de una sesión de Claude Code, para decidir cuándo recordar que se guarde. */
export interface EstadoSesion {
  /** Inicio de la sesión (ms). */
  inicio: number;
  /** Último recordatorio de guardar (ms). */
  ultimoAviso?: number;
  /** No se vuelve a preguntar al servidor antes de este momento (ms). */
  siguiente?: number;
}

/** No se recuerda nada en los primeros 5 minutos de sesión. */
export const MIN_SESION_MS = 5 * 60_000;
/** Se recuerda si el autor lleva 15 minutos de sesión sin guardar. */
export const SIN_GUARDAR_MS = 15 * 60_000;
/** Entre dos recordatorios pasan al menos 15 minutos (si no hay nada que guardar, no se insiste). */
export const ENTRE_AVISOS_MS = 15 * 60_000;
/** Los estados de sesión de más de 7 días se borran. */
const CADUCIDAD_MS = 7 * 24 * 60 * 60_000;

/** Nombre de archivo seguro a partir del id de sesión: solo [A-Za-z0-9_-]. */
function nombreSeguro(sesion: string): string {
  return sesion.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200) || '_';
}

const ruta = (dir: string, sesion: string): string => join(dir, `${nombreSeguro(sesion)}.sesion.json`);

/** Estado guardado de la sesión, o null si no hay o está corrupto. */
export async function leerSesion(dir: string, sesion: string): Promise<EstadoSesion | null> {
  try {
    const j = JSON.parse(await readFile(ruta(dir, sesion), 'utf8')) as Record<string, unknown>;
    if (!Number.isFinite(j.inicio)) return null;
    const e: EstadoSesion = { inicio: j.inicio as number };
    if (Number.isFinite(j.ultimoAviso)) e.ultimoAviso = j.ultimoAviso as number;
    if (Number.isFinite(j.siguiente)) e.siguiente = j.siguiente as number;
    return e;
  } catch {
    return null;
  }
}

/** Guarda el estado de forma atómica (temporal + rename). */
export async function guardarSesion(dir: string, sesion: string, estado: EstadoSesion): Promise<void> {
  await mkdir(dir, { recursive: true });
  const destino = ruta(dir, sesion);
  const temporal = `${destino}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temporal, JSON.stringify(estado));
    await rename(temporal, destino);
  } catch (e) {
    await rm(temporal, { force: true });
    throw e;
  }
}

/**
 * Comprobación local, sin red: la sesión ya ha rodado, no se ha avisado hace poco y ya ha llegado
 * el momento apuntado para volver a mirar. Así no se pregunta al servidor antes de cada prompt.
 */
export function puedeAvisar(e: EstadoSesion, ahora: number): boolean {
  if (ahora - e.inicio < MIN_SESION_MS) return false;
  if (e.siguiente !== undefined && ahora < e.siguiente) return false;
  return e.ultimoAviso === undefined || ahora - e.ultimoAviso >= ENTRE_AVISOS_MS;
}

/**
 * Momento a partir del cual toca recordar que se guarde: `SIN_GUARDAR_MS` después de la última
 * escritura del autor. Una escritura anterior al inicio de la sesión no cuenta (manda el inicio).
 */
export function momentoDeAviso(e: EstadoSesion, ultimaEscritura: string | null): number {
  const ultima = ultimaEscritura ? Date.parse(ultimaEscritura) : Number.NaN;
  return (Number.isFinite(ultima) ? Math.max(ultima, e.inicio) : e.inicio) + SIN_GUARDAR_MS;
}

/** Borra los estados de sesión caducados (y los `.offset`/`.lock` del hook anterior). No lanza. */
export async function limpiarSesionesViejas(dir: string, ahora: number): Promise<void> {
  let nombres: string[];
  try {
    nombres = await readdir(dir);
  } catch {
    return;
  }
  for (const n of nombres) {
    if (!/\.(sesion\.json|offset|lock)$/.test(n)) continue;
    try {
      if (ahora - (await stat(join(dir, n))).mtimeMs > CADUCIDAD_MS) await rm(join(dir, n), { force: true });
    } catch {
      // Otro proceso pudo borrarlo a la vez: no importa.
    }
  }
}
