// Modo local: la memoria vive en un archivo SQLite de este equipo y el propio plugin atiende las
// herramientas MCP, sin servidor, sin Docker y sin token. Mismas herramientas, textos y límites
// que el servidor del equipo (`herramientas.ts`, `limites.ts`).
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ConfigLocal } from './config.ts';
import { abrirDb, type Db, type TipoNota } from './db.ts';
import {
  DESCRIPCIONES,
  PARAMETROS,
  comoNotas,
  comoTexto,
  conFragmento,
  fallo,
  indice,
  noExiste,
  type ResultadoHerramienta,
} from './herramientas.ts';
import { MAX_CONSULTA, MAX_CUERPO, MAX_ID, MAX_LIMITE, MAX_MODELO, MAX_TITULO, TIPOS } from './limites.ts';
import { apagado, esObjeto, exito, fallo as falloRpc, peticiones, type Peticion, type Proxy } from './proxy.ts';

const PARAMETROS_INVALIDOS = -32602;

/** Abre (y crea si hace falta) la base local. */
export function abrirLocal(cfg: ConfigLocal): Db {
  mkdirSync(dirname(cfg.db), { recursive: true, mode: 0o700 });
  return abrirDb(cfg.db);
}

const texto = (descripcion: string, maxLength: number, minLength = 1) => ({ type: 'string', minLength, maxLength, description: descripcion });
const limite = { type: 'integer', minimum: 1, maximum: MAX_LIMITE, description: PARAMETROS.limite };
const id = texto(PARAMETROS.id, MAX_ID);

const esquema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

export const HERRAMIENTAS = [
  {
    name: 'memoria_buscar',
    description: DESCRIPCIONES.memoria_buscar,
    inputSchema: esquema({ consulta: texto(PARAMETROS.consulta, MAX_CONSULTA, 0), limite }, ['consulta']),
  },
  { name: 'memoria_obtener', description: DESCRIPCIONES.memoria_obtener, inputSchema: esquema({ id }, ['id']) },
  {
    name: 'memoria_guardar',
    description: DESCRIPCIONES.memoria_guardar,
    inputSchema: esquema(
      {
        tipo: { type: 'string', enum: TIPOS, description: PARAMETROS.tipo },
        titulo: texto(PARAMETROS.titulo, MAX_TITULO),
        cuerpo: texto(PARAMETROS.cuerpo, MAX_CUERPO),
        modelo: texto(PARAMETROS.modelo, MAX_MODELO),
      },
      ['tipo', 'titulo', 'cuerpo'],
    ),
  },
  {
    name: 'memoria_actualizar',
    description: DESCRIPCIONES.memoria_actualizar,
    inputSchema: esquema(
      { id, titulo: texto(PARAMETROS.tituloNuevo, MAX_TITULO), cuerpo: texto(PARAMETROS.cuerpoNuevo, MAX_CUERPO) },
      ['id'],
    ),
  },
  { name: 'memoria_borrar', description: DESCRIPCIONES.memoria_borrar, inputSchema: esquema({ id }, ['id']) },
  { name: 'memoria_listar', description: DESCRIPCIONES.memoria_listar, inputSchema: esquema({ limite }) },
];

/** Argumentos que no cumplen el contrato: se devuelven al agente como resultado con error. */
class ArgumentoInvalido extends Error {}

function cadena(args: Record<string, unknown>, clave: string, max: number, opcional: false, min?: number): string;
function cadena(args: Record<string, unknown>, clave: string, max: number, opcional: true, min?: number): string | undefined;
function cadena(args: Record<string, unknown>, clave: string, max: number, opcional: boolean, min = 1): string | undefined {
  const v = args[clave];
  if (v === undefined && opcional) return undefined;
  if (typeof v !== 'string') throw new ArgumentoInvalido(`${clave} debe ser un texto`);
  if (v.length < min) throw new ArgumentoInvalido(`${clave} no puede estar vacío`);
  if (v.length > max) throw new ArgumentoInvalido(`${clave} no puede superar los ${max} caracteres`);
  return v;
}

function entero(args: Record<string, unknown>, clave: string): number | undefined {
  const v = args[clave];
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_LIMITE) {
    throw new ArgumentoInvalido(`${clave} debe ser un entero entre 1 y ${MAX_LIMITE}`);
  }
  return v;
}

function llamar(db: Db, proyecto: string, autor: string, nombre: string, args: Record<string, unknown>): ResultadoHerramienta | null {
  switch (nombre) {
    case 'memoria_buscar':
      return comoNotas(db.buscar(proyecto, cadena(args, 'consulta', MAX_CONSULTA, false, 0), entero(args, 'limite') ?? 5).map(conFragmento));
    case 'memoria_obtener': {
      const n = db.obtener(proyecto, cadena(args, 'id', MAX_ID, false));
      return n ? comoNotas(n) : noExiste(String(args.id));
    }
    case 'memoria_guardar': {
      const tipo = args.tipo;
      if (typeof tipo !== 'string' || !(TIPOS as readonly string[]).includes(tipo)) {
        throw new ArgumentoInvalido('el tipo debe ser decision, correccion, convencion, bug o referencia');
      }
      const titulo = cadena(args, 'titulo', MAX_TITULO, false);
      const cuerpo = cadena(args, 'cuerpo', MAX_CUERPO, false);
      const modelo = cadena(args, 'modelo', MAX_MODELO, true);
      return comoTexto({ id: db.crear({ proyecto, tipo: tipo as TipoNota, titulo, cuerpo, sesionOrigen: null, autor, modelo }).id });
    }
    case 'memoria_actualizar': {
      const nota = cadena(args, 'id', MAX_ID, false);
      const titulo = cadena(args, 'titulo', MAX_TITULO, true);
      const cuerpo = cadena(args, 'cuerpo', MAX_CUERPO, true);
      if (titulo === undefined && cuerpo === undefined) return fallo('Indica al menos titulo o cuerpo.');
      const n = db.actualizar(proyecto, nota, { titulo, cuerpo }, autor);
      return n ? comoTexto({ id: n.id }) : noExiste(nota);
    }
    case 'memoria_borrar': {
      const nota = cadena(args, 'id', MAX_ID, false);
      return db.borrar(proyecto, nota) ? comoTexto({ id: nota }) : noExiste(nota);
    }
    case 'memoria_listar':
      return comoNotas(db.listar(proyecto, entero(args, 'limite') ?? 20).map(indice));
    default:
      return null;
  }
}

/**
 * Servidor MCP local con la misma interfaz que el proxy. La base se abre en la primera llamada a
 * una herramienta: conectarse nunca falla, aunque el archivo no se pueda abrir.
 */
export function crearLocal(cfg: ConfigLocal, proyecto: string): Proxy {
  let db: Db | null = null;

  function responder(p: Peticion): unknown {
    if (p.method === 'tools/list') return exito(p.id, { tools: HERRAMIENTAS });
    if (p.method !== 'tools/call') return apagado(p);
    const params = esObjeto(p.params) ? p.params : {};
    const nombre = typeof params.name === 'string' ? params.name : '';
    const args = esObjeto(params.arguments) ? params.arguments : {};
    if (!HERRAMIENTAS.some((h) => h.name === nombre)) return falloRpc(p.id, PARAMETROS_INVALIDOS, `Herramienta desconocida: ${nombre}`);
    try {
      db ??= abrirLocal(cfg);
      return exito(p.id, llamar(db, proyecto, cfg.autor, nombre, args));
    } catch (e) {
      if (e instanceof ArgumentoInvalido) return exito(p.id, fallo(`Parámetros no válidos: ${e.message}.`));
      return exito(p.id, fallo('Memoria local: no se pudo leer o escribir la base de notas.'));
    }
  }

  return { atender: async (mensaje) => peticiones(mensaje).map(responder) };
}
