// Servidor MCP del plugin (stdio): un proxy hacia el servidor de memoria del equipo. Claude Code
// lo arranca en la carpeta del proyecto; de ahí sale a qué proyecto pertenecen las notas.
import { createInterface } from 'node:readline';
import { cargarConfig } from './config.ts';
import { buscarMemoria } from './proyecto.ts';
import { crearProxy } from './proxy.ts';

const PARSE_ERROR = -32700;

const escribir = (mensaje: unknown): void => {
  process.stdout.write(`${JSON.stringify(mensaje)}\n`);
};

async function main(): Promise<void> {
  const cfg = cargarConfig(process.env);
  const memoria = await buscarMemoria(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const destino = cfg && memoria?.proyecto ? { cfg, proyecto: memoria.proyecto } : null;
  // stdout es solo para el protocolo: lo demás, a stderr (Claude Code lo guarda en sus registros).
  if (!destino) {
    const motivo = !memoria ? 'el proyecto no tiene .memoria.json' : !memoria.proyecto ? '.memoria.json no es válido' : 'falta el token del plugin';
    process.stderr.write(`memoria: sin herramientas (${motivo})\n`);
  }
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let proxy = crearProxy(destino, { notificar: escribir });
  // Con token pero sin `.memoria.json`, se espera a que se active el proyecto (`/memoria:activar`):
  // al aparecer el archivo se pasa al proxy real y se avisa a Claude Code, sin reiniciarlo.
  if (cfg && !memoria) {
    const espera = setInterval(async () => {
      const ahora = await buscarMemoria(dir).catch(() => null);
      if (!ahora?.proyecto) return;
      clearInterval(espera);
      proxy = crearProxy({ cfg, proyecto: ahora.proyecto }, { notificar: escribir });
      escribir({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }, Number(process.env.MEMORIA_VIGILAR_MS) || 3000);
    // No debe mantener vivo el proceso cuando Claude Code cierra la conexión.
    espera.unref();
  }

  const pendientes = new Set<Promise<void>>();
  const lineas = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lineas.on('line', (linea) => {
    if (!linea.trim()) return;
    let mensaje: unknown;
    try {
      mensaje = JSON.parse(linea);
    } catch {
      escribir({ jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'JSON no válido' } });
      return;
    }
    const tarea = proxy
      .atender(mensaje)
      .then((respuestas) => respuestas.forEach(escribir))
      .catch(() => {})
      .finally(() => pendientes.delete(tarea));
    pendientes.add(tarea);
  });
  // Al cerrarse stdin (Claude Code termina) se acaban las respuestas en curso y se sale.
  await new Promise<void>((r) => lineas.on('close', () => r()));
  await Promise.all(pendientes);
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
