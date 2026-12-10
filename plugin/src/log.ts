import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TOPE_BYTES = 256 * 1024;
const CONSERVAR_BYTES = 128 * 1024;

/**
 * Descripción genérica de un error: solo su código o nombre. Nunca el mensaje ni la traza,
 * que podrían llevar texto de la conversación, la URL con credenciales o el token.
 */
export function describirError(e: unknown): string {
  const codigo = (e as { code?: unknown } | null)?.code;
  if (typeof codigo === 'string' && /^[A-Z0-9_]{1,40}$/.test(codigo)) return codigo;
  const nombre = (e as { name?: unknown } | null)?.name;
  return typeof nombre === 'string' && /^[A-Za-z]{1,40}$/.test(nombre) ? nombre : 'Error';
}

/** Añade una línea a `dirEstado/hook.log` (evento, sesión, resultado y mensaje genérico). No lanza nunca. */
export async function registrar(dirEstado: string, evento: string, sesion: string, resultado: string, mensaje?: string): Promise<void> {
  try {
    await mkdir(dirEstado, { recursive: true });
    const ruta = join(dirEstado, 'hook.log');
    const limpio = (s: string): string => s.replace(/[^\w.:-]/g, '_').slice(0, 100);
    const linea = `${new Date().toISOString()} ${limpio(evento)} sesion=${limpio(sesion)} ${limpio(resultado)}${mensaje ? ` (${limpio(mensaje)})` : ''}\n`;
    await appendFile(ruta, linea);
    if ((await stat(ruta)).size > TOPE_BYTES) {
      // Se trunca al inicio: se conserva el final, empezando en una línea completa.
      const buf = await readFile(ruta);
      let resto = buf.subarray(buf.length - CONSERVAR_BYTES);
      const salto = resto.indexOf(0x0a);
      if (salto >= 0) resto = resto.subarray(salto + 1);
      await writeFile(ruta, resto);
    }
  } catch {
    // El registro nunca debe romper el hook.
  }
}
