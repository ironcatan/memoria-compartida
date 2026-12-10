// Proyectos donde el usuario ha dicho que no quiere la memoria compartida: el hook no vuelve a
// sugerir activarla en ellos. Se guardan por raíz del repositorio, en la carpeta de estado.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ARCHIVO = 'rechazados.json';

async function leer(dirEstado: string): Promise<string[]> {
  try {
    const lista: unknown = JSON.parse(await readFile(join(dirEstado, ARCHIVO), 'utf8'));
    return Array.isArray(lista) ? lista.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

export async function estaRechazado(dirEstado: string, raiz: string): Promise<boolean> {
  return (await leer(dirEstado)).includes(raiz);
}

export async function rechazar(dirEstado: string, raiz: string): Promise<void> {
  const lista = await leer(dirEstado);
  if (lista.includes(raiz)) return;
  await mkdir(dirEstado, { recursive: true });
  await writeFile(join(dirEstado, ARCHIVO), `${JSON.stringify([...lista, raiz], null, 2)}\n`);
}
