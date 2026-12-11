import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { redactar } from './secretos.ts';
import { MAX_TERMINO, MAX_TERMINOS } from './limites.ts';

export type TipoNota = 'decision' | 'correccion' | 'convencion' | 'bug' | 'referencia';

export interface Nota {
  id: string;
  proyecto: string;
  tipo: TipoNota;
  titulo: string;
  cuerpo: string;
  sesionOrigen: string | null;
  autor: string;
  /** Modelo que escribió la nota (lo indica el agente al guardar); null si no se sabe. */
  modelo: string | null;
  creada: string;
  actualizada: string;
}

export interface ResumenProyecto {
  proyecto: string;
  notas: number;
  actualizada: string;
}

export type Rol = 'admin' | 'usuario';

export interface TokenGuardado {
  id: string;
  nombre: string;
  rol: Rol;
  creado: string;
  revocado: string | null;
}

/** Huella con la que se guarda un token: son aleatorios y largos, así que basta SHA-256 (sin sal ni coste). */
export const huellaToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface Db {
  /** Crea un token aleatorio y guarda solo su huella. El token en claro solo existe en lo que devuelve. */
  crearToken(nombre: string, rol: Rol): TokenGuardado & { token: string };
  /** Dueño del token con esa huella, si existe y no está revocado. */
  tokenPorHuella(huella: string): TokenGuardado | null;
  listarTokens(): TokenGuardado[];
  revocarToken(id: string): boolean;
  /** Número de tokens sin revocar. */
  contarTokens(): number;
  crear(n: Omit<Nota, 'id' | 'creada' | 'actualizada' | 'modelo'> & { modelo?: string | null }): Nota;
  actualizar(
    proyecto: string,
    id: string,
    cambios: { tipo?: TipoNota; titulo?: string; cuerpo?: string },
  ): Nota | null;
  borrar(proyecto: string, id: string): boolean;
  obtener(proyecto: string, id: string): Nota | null;
  /** Fecha de la última nota creada por `autor` en el proyecto (o actualizada después), o null. */
  ultimaEscritura(proyecto: string, autor: string): string | null;
  buscar(proyecto: string, consulta: string, limite?: number): Nota[];
  listar(proyecto: string, limite?: number): Nota[];
  /** Proyectos con notas vivas: nombre, número de notas y fecha de la última actualización. */
  proyectos(): ResumenProyecto[];
  // Ejecuta fn en una transacción: si lanza, se deshace todo y se relanza el error.
  transaccion<T>(fn: () => T): T;
  cerrar(): void;
}

const COLUMNAS = `n.id, n.proyecto, n.tipo, n.titulo, n.cuerpo, n.sesion_origen AS sesionOrigen,
  n.autor, n.modelo, n.creada, n.actualizada`;

// Convierte texto libre en términos entre comillas dobles unidos por OR,
// para no depender de la sintaxis de FTS5 (comillas, guiones, «:», «*»...).
// Como mucho 64 términos de 50 caracteres: una consulta enorme no bloquea el servidor
// (DatabaseSync es síncrono).
function sanearConsulta(consulta: string): string {
  const terminos: string[] = [];
  for (const bruto of consulta.split(/\s+/)) {
    const t = Array.from(bruto.replace(/"/g, '').trim()).slice(0, MAX_TERMINO).join('');
    if (!/[\p{L}\p{N}]/u.test(t)) continue;
    terminos.push(`"${t}"`);
    if (terminos.length >= MAX_TERMINOS) break;
  }
  return terminos.join(' OR ');
}

// En SQLite un LIMIT negativo significa «sin límite»: se fuerza un entero >= 1.
function acotarLimite(limite: number, porDefecto: number): number {
  if (!Number.isFinite(limite)) return porDefecto;
  return Math.max(1, Math.trunc(limite));
}

export function abrirDb(ruta: string): Db {
  const db = new DatabaseSync(ruta);
  if (ruta !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  // Varios procesos (sesiones de Claude Code, el hook) pueden escribir a la vez en la base local.
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS notas (
      rowid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      proyecto TEXT NOT NULL,
      tipo TEXT NOT NULL,
      titulo TEXT NOT NULL,
      cuerpo TEXT NOT NULL,
      sesion_origen TEXT,
      autor TEXT NOT NULL,
      creada TEXT NOT NULL,
      actualizada TEXT NOT NULL,
      borrada INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notas_proyecto ON notas (proyecto, borrada, actualizada);
    CREATE TABLE IF NOT EXISTS tokens (
      id TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      huella TEXT NOT NULL UNIQUE,
      rol TEXT NOT NULL,
      creado TEXT NOT NULL,
      revocado TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS notas_fts USING fts5(titulo, cuerpo);
    CREATE TRIGGER IF NOT EXISTS notas_ai AFTER INSERT ON notas BEGIN
      INSERT INTO notas_fts (rowid, titulo, cuerpo) VALUES (new.rowid, new.titulo, new.cuerpo);
    END;
    CREATE TRIGGER IF NOT EXISTS notas_au AFTER UPDATE ON notas BEGIN
      DELETE FROM notas_fts WHERE rowid = old.rowid;
      INSERT INTO notas_fts (rowid, titulo, cuerpo) VALUES (new.rowid, new.titulo, new.cuerpo);
    END;
    CREATE TRIGGER IF NOT EXISTS notas_ad AFTER DELETE ON notas BEGIN
      DELETE FROM notas_fts WHERE rowid = old.rowid;
    END;
  `);
  // Bases anteriores a la columna `modelo`: se añade (nullable) si falta.
  const columnas = db.prepare('PRAGMA table_info(notas)').all() as unknown as { name: string }[];
  if (!columnas.some((c) => c.name === 'modelo')) db.exec('ALTER TABLE notas ADD COLUMN modelo TEXT');

  const obtener = (proyecto: string, id: string): Nota | null =>
    (db
      .prepare(`SELECT ${COLUMNAS} FROM notas n WHERE n.proyecto = ? AND n.id = ? AND n.borrada = 0`)
      .get(proyecto, id) as unknown as Nota | undefined) ?? null;

  const COLUMNAS_TOKEN = 'id, nombre, rol, creado, revocado';

  return {
    crearToken(nombre, rol) {
      const token = randomBytes(24).toString('hex');
      const fila = { id: randomUUID(), nombre, rol, creado: new Date().toISOString(), revocado: null };
      db.prepare('INSERT INTO tokens (id, nombre, huella, rol, creado) VALUES (?, ?, ?, ?, ?)').run(
        fila.id,
        nombre,
        huellaToken(token),
        rol,
        fila.creado,
      );
      return { ...fila, token };
    },

    tokenPorHuella(huella) {
      return (
        (db
          .prepare(`SELECT ${COLUMNAS_TOKEN} FROM tokens WHERE huella = ? AND revocado IS NULL`)
          .get(huella) as unknown as TokenGuardado | undefined) ?? null
      );
    },

    listarTokens() {
      return db.prepare(`SELECT ${COLUMNAS_TOKEN} FROM tokens ORDER BY creado DESC`).all() as unknown as TokenGuardado[];
    },

    revocarToken(id) {
      const r = db
        .prepare('UPDATE tokens SET revocado = ? WHERE id = ? AND revocado IS NULL')
        .run(new Date().toISOString(), id);
      return Number(r.changes) > 0;
    },

    contarTokens() {
      const r = db.prepare('SELECT COUNT(*) AS n FROM tokens WHERE revocado IS NULL').get() as { n: number };
      return Number(r.n);
    },

    cerrar() {
      db.close();
    },

    // Síncrona: fn no puede ser async (el COMMIT se haría antes de acabar) ni abrir otra transacción.
    transaccion<T>(fn: () => T): T {
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },

    // Toda escritura (API, MCP o cualquier otro cliente) pasa por el filtro de secretos:
    // las notas manuales no dependen de que el cliente lo haya aplicado.
    crear(entrada) {
      const n = { ...entrada, modelo: entrada.modelo ?? null, titulo: redactar(entrada.titulo), cuerpo: redactar(entrada.cuerpo) };
      const ahora = new Date().toISOString();
      const id = randomUUID();
      db.prepare(
        `INSERT INTO notas (id, proyecto, tipo, titulo, cuerpo, sesion_origen, autor, modelo, creada, actualizada)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, n.proyecto, n.tipo, n.titulo, n.cuerpo, n.sesionOrigen, n.autor, n.modelo, ahora, ahora);
      return { ...n, id, creada: ahora, actualizada: ahora };
    },

    actualizar(proyecto, id, cambios) {
      const actual = obtener(proyecto, id);
      if (!actual) return null;
      const tipo = cambios.tipo ?? actual.tipo;
      const titulo = cambios.titulo !== undefined ? redactar(cambios.titulo) : actual.titulo;
      const cuerpo = cambios.cuerpo !== undefined ? redactar(cambios.cuerpo) : actual.cuerpo;
      const ahora = new Date().toISOString();
      db.prepare(
        `UPDATE notas SET tipo = ?, titulo = ?, cuerpo = ?, actualizada = ?
         WHERE proyecto = ? AND id = ? AND borrada = 0`,
      ).run(tipo, titulo, cuerpo, ahora, proyecto, id);
      return { ...actual, tipo, titulo, cuerpo, actualizada: ahora };
    },

    borrar(proyecto, id) {
      const r = db
        .prepare(`UPDATE notas SET borrada = 1 WHERE proyecto = ? AND id = ? AND borrada = 0`)
        .run(proyecto, id);
      return Number(r.changes) > 0;
    },

    obtener,

    ultimaEscritura(proyecto, autor) {
      const r = db
        .prepare(`SELECT MAX(actualizada) AS ultima FROM notas WHERE proyecto = ? AND autor = ? AND borrada = 0`)
        .get(proyecto, autor) as { ultima: string | null } | undefined;
      return r?.ultima ?? null;
    },

    buscar(proyecto, consulta, limite = 5) {
      const q = sanearConsulta(consulta);
      if (!q) return [];
      return db
        .prepare(
          `SELECT ${COLUMNAS} FROM notas_fts f JOIN notas n ON n.rowid = f.rowid
           WHERE notas_fts MATCH ? AND n.proyecto = ? AND n.borrada = 0
           ORDER BY bm25(notas_fts) LIMIT ?`,
        )
        .all(q, proyecto, acotarLimite(limite, 5)) as unknown as Nota[];
    },

    proyectos() {
      return db
        .prepare(
          `SELECT proyecto, COUNT(*) AS notas, MAX(actualizada) AS actualizada FROM notas
           WHERE borrada = 0 GROUP BY proyecto ORDER BY actualizada DESC`,
        )
        .all() as unknown as ResumenProyecto[];
    },

    listar(proyecto, limite = 20) {
      return db
        .prepare(
          `SELECT ${COLUMNAS} FROM notas n WHERE n.proyecto = ? AND n.borrada = 0
           ORDER BY n.actualizada DESC, n.rowid DESC LIMIT ?`,
        )
        .all(proyecto, acotarLimite(limite, 20)) as unknown as Nota[];
    },
  };
}
