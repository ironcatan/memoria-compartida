// Hook del plugin para `SessionStart` y `UserPromptSubmit`: inyecta el protocolo de memoria y el
// índice del proyecto, o un recordatorio de guardar. Quien guarda es el propio agente por MCP.
import { cargarConfig } from './config.ts';
import { atender, type EntradaHook } from './eventos.ts';

/** Plazo para recibir stdin completo. */
const PLAZO_STDIN_MS = 5_000;
const EVENTOS = ['SessionStart', 'UserPromptSubmit'];

async function leerStdin(): Promise<string> {
  const trozos: Buffer[] = [];
  for await (const t of process.stdin) trozos.push(t as Buffer);
  return Buffer.concat(trozos).toString('utf8');
}

function parsear(texto: string): EntradaHook | null {
  try {
    const j = JSON.parse(texto) as Record<string, unknown>;
    if (!j || typeof j !== 'object') return null;
    const { session_id, cwd, hook_event_name } = j;
    if (typeof session_id !== 'string' || !session_id) return null;
    if (typeof cwd !== 'string' || !cwd) return null;
    if (typeof hook_event_name !== 'string' || !EVENTOS.includes(hook_event_name)) return null;
    return { session_id, cwd, hook_event_name: hook_event_name as EntradaHook['hook_event_name'] };
  } catch {
    return null;
  }
}

/** El hook no debe frenar a Claude Code: sale 0 pase lo que pase. */
async function main(): Promise<void> {
  // Si stdin no se cierra, no esperamos para siempre.
  const guardia = setTimeout(() => process.exit(0), PLAZO_STDIN_MS);
  let texto: string;
  try {
    texto = await leerStdin();
  } finally {
    clearTimeout(guardia);
  }
  const entrada = parsear(texto);
  if (!entrada) return;
  const salida = await atender(entrada, cargarConfig(process.env));
  if (salida) await new Promise<void>((r) => process.stdout.write(salida, () => r()));
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
