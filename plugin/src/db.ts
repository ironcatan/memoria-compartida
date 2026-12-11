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
  /** Proyectos a los que da acceso; null = todos. Los administradores siempre tienen null. */
  proyectos: string[] | null;
}

/** Resumen para el panel de administración. Fechas ISO; `semanas` va de la más antigua a la actual. */
export interface Estadisticas {
  notas: number;
  creadasSemana: number;
  semanas: { desde: string; notas: number }[];
  tipos: { tipo: string; notas: number }[];
  personas: { autor: string; creadas: number; actualizadas: number; ultimoGuardado: string | null; modelo: string | null }[];
  proyectos: { proyecto: string; notas: number; personas: number; actualizada: string; viejas: number }[];
}

/** Huella con la que se guarda un token: son aleatorios y largos, así que basta SHA-256 (sin sal ni coste). */
export const huellaToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface Db {
  /** Crea un token aleatorio y guarda solo su huella. El token en claro solo existe en lo que devuelve. */
  crearToken(nombre: string, rol: Rol, proyectos?: string[] | null): TokenGuardado & { token: string };
  /** Cambia los proyectos de un token activo (null = todos). false si no existe o está revocado. */
  cambiarProyectosToken(id: string, proyectos: string[] | null): boolean;
  /** Apunta que `nombre` ha usado su token ahora. */
  registrarUso(nombre: string): void;
  /** Último uso de cada nombre (nombre -> fecha ISO). */
  usos(): Map<string, string>;
  estadisticas(ahora?: Date): Estadisticas;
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
    /** Quién hace el cambio (se guarda para el panel; no cambia el autor de la nota). */
    por?: string,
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
  // Bases anteriores: se añaden las columnas que falten (todas admiten null).
  const anadir = (tabla: string, columna: string, tipo: string): void => {
    const cols = db.prepare(`PRAGMA table_info(${tabla})`).all() as unknown as { name: string }[];
    if (!cols.some((c) => c.name === columna)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`);
  };
  anadir('notas', 'modelo', 'TEXT');
  anadir('notas', 'actualizada_por', 'TEXT');
  anadir('tokens', 'proyectos', 'TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS uso_tokens (nombre TEXT PRIMARY KEY, ultimo TEXT NOT NULL)');

  const obtener = (proyecto: string, id: string): Nota | null =>
    (db
      .prepare(`SELECT ${COLUMNAS} FROM notas n WHERE n.proyecto = ? AND n.id = ? AND n.borrada = 0`)
      .get(proyecto, id) as unknown as Nota | undefined) ?? null;

  const COLUMNAS_TOKEN = 'id, nombre, rol, creado, revocado, proyectos';
  const comoToken = (f: Record<string, unknown>): TokenGuardado => ({
    ...(f as unknown as TokenGuardado),
    proyectos: typeof f.proyectos === 'string' ? (JSON.parse(f.proyectos) as string[]) : null,
  });
  // Sin duplicados y en orden estable; los administradores acceden siempre a todo.
  const normalizar = (rol: Rol, proyectos: string[] | null | undefined): string | null =>
    rol === 'admin' || proyectos == null ? null : JSON.stringify([...new Set(proyectos)].sort());

  return {
    crearToken(nombre, rol, proyectos = null) {
      const token = randomBytes(24).toString('hex');
      const json = normalizar(rol, proyectos);
      const fila = { id: randomUUID(), nombre, rol, creado: new Date().toISOString(), revocado: null };
      db.prepare('INSERT INTO tokens (id, nombre, huella, rol, creado, proyectos) VALUES (?, ?, ?, ?, ?, ?)').run(
        fila.id,
        nombre,
        huellaToken(token),
        rol,
        fila.creado,
        json,
      );
      return { ...fila, proyectos: json === null ? null : (JSON.parse(json) as string[]), token };
    },

    cambiarProyectosToken(id, proyectos) {
      const t = db.prepare('SELECT rol FROM tokens WHERE id = ? AND revocado IS NULL').get(id) as { rol: Rol } | undefined;
      if (!t) return false;
      db.prepare('UPDATE tokens SET proyectos = ? WHERE id = ?').run(normalizar(t.rol, proyectos), id);
      return true;
    },

    tokenPorHuella(huella) {
      const f = db.prepare(`SELECT ${COLUMNAS_TOKEN} FROM tokens WHERE huella = ? AND revocado IS NULL`).get(huella);
      return f ? comoToken(f as Record<string, unknown>) : null;
    },

    listarTokens() {
      return (db.prepare(`SELECT ${COLUMNAS_TOKEN} FROM tokens ORDER BY creado DESC`).all() as Record<string, unknown>[]).map(comoToken);
    },

    registrarUso(nombre) {
      db.prepare(
        'INSERT INTO uso_tokens (nombre, ultimo) VALUES (?, ?) ON CONFLICT (nombre) DO UPDATE SET ultimo = excluded.ultimo',
      ).run(nombre, new Date().toISOString());
    },

    usos() {
      const filas = db.prepare('SELECT nombre, ultimo FROM uso_tokens').all() as { nombre: string; ultimo: string }[];
      return new Map(filas.map((f) => [f.nombre, f.ultimo]));
    },

    estadisticas(ahora = new Date()) {
      const DIA = 86_400_000;
      const hace = (dias: number) => new Date(ahora.getTime() - dias * DIA).toISOString();
      const uno = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).get(...p) as T;
      const todos = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p) as T[];

      // 12 semanas que acaban hoy (la última incluye el día de hoy).
      const inicio = new Date(ahora.getTime() - 12 * 7 * DIA + DIA);
      inicio.setUTCHours(0, 0, 0, 0);
      const semanas = Array.from({ length: 12 }, (_, i) => ({
        desde: new Date(inicio.getTime() + i * 7 * DIA).toISOString(),
        notas: 0,
      }));
      for (const { creada } of todos<{ creada: string }>('SELECT creada FROM notas WHERE borrada = 0 AND creada >= ?', inicio.toISOString())) {
        const i = Math.floor((Date.parse(creada) - inicio.getTime()) / (7 * DIA));
        if (i >= 0 && i < 12) semanas[i].notas += 1;
      }

      const personas = todos<{ autor: string; creadas: number; ultimo: string | null }>(
        `SELECT autor, SUM(borrada = 0) AS creadas, MAX(creada) AS ultimo FROM notas GROUP BY autor`,
      );
      const actualizadas = new Map(
        todos<{ por: string; n: number }>(
          `SELECT actualizada_por AS por, COUNT(*) AS n FROM notas WHERE actualizada_por IS NOT NULL AND borrada = 0 GROUP BY actualizada_por`,
        ).map((f) => [f.por, Number(f.n)]),
      );
      const ultimaActualizacion = new Map(
        todos<{ por: string; u: string }>(
          `SELECT actualizada_por AS por, MAX(actualizada) AS u FROM notas WHERE actualizada_por IS NOT NULL GROUP BY actualizada_por`,
        ).map((f) => [f.por, f.u]),
      );
      const modelos = new Map<string, string>();
      for (const f of todos<{ autor: string; modelo: string }>(
        `SELECT autor, modelo FROM notas WHERE modelo IS NOT NULL AND borrada = 0
         GROUP BY autor, modelo ORDER BY autor, COUNT(*) DESC, MAX(creada) DESC`,
      )) {
        if (!modelos.has(f.autor)) modelos.set(f.autor, f.modelo);
      }

      return {
        notas: Number(uno<{ n: number }>('SELECT COUNT(*) AS n FROM notas WHERE borrada = 0').n),
        creadasSemana: Number(uno<{ n: number }>('SELECT COUNT(*) AS n FROM notas WHERE borrada = 0 AND creada >= ?', hace(7)).n),
        semanas,
        tipos: todos<{ tipo: string; notas: number }>(
          'SELECT tipo, COUNT(*) AS notas FROM notas WHERE borrada = 0 GROUP BY tipo ORDER BY notas DESC, tipo',
        ).map((f) => ({ tipo: f.tipo, notas: Number(f.notas) })),
        // Quien ha creado notas y quien solo ha actualizado las de otros.
        personas: [...new Set([...personas.map((p) => p.autor), ...ultimaActualizacion.keys()])]
          .map((autor) => {
            const p = personas.find((x) => x.autor === autor);
            const ultimoGuardado = [p?.ultimo, ultimaActualizacion.get(autor)].filter((x): x is string => !!x).sort().pop() ?? null;
            return { autor, creadas: Number(p?.creadas ?? 0), actualizadas: actualizadas.get(autor) ?? 0, ultimoGuardado, modelo: modelos.get(autor) ?? null };
          })
          .sort((a, b) => b.creadas - a.creadas || a.autor.localeCompare(b.autor)),
        proyectos: todos<{ proyecto: string; notas: number; personas: number; actualizada: string; viejas: number }>(
          `SELECT proyecto, COUNT(*) AS notas, COUNT(DISTINCT autor) AS personas, MAX(actualizada) AS actualizada,
             SUM(actualizada < ?) AS viejas
           FROM notas WHERE borrada = 0 GROUP BY proyecto ORDER BY actualizada DESC`,
          hace(90),
        ).map((f) => ({ ...f, notas: Number(f.notas), personas: Number(f.personas), viejas: Number(f.viejas) })),
      };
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

    actualizar(proyecto, id, cambios, por) {
      const actual = obtener(proyecto, id);
      if (!actual) return null;
      const tipo = cambios.tipo ?? actual.tipo;
      const titulo = cambios.titulo !== undefined ? redactar(cambios.titulo) : actual.titulo;
      const cuerpo = cambios.cuerpo !== undefined ? redactar(cambios.cuerpo) : actual.cuerpo;
      const ahora = new Date().toISOString();
      db.prepare(
        `UPDATE notas SET tipo = ?, titulo = ?, cuerpo = ?, actualizada = ?, actualizada_por = COALESCE(?, actualizada_por)
         WHERE proyecto = ? AND id = ? AND borrada = 0`,
      ).run(tipo, titulo, cuerpo, ahora, por ?? null, proyecto, id);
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
