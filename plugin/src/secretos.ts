// Filtro de secretos: cada regla es una expresión regular nombrada. Para ampliar,
// añade una entrada a REGLAS (las específicas, antes que las genéricas).
// Todas están escritas sin retroceso exponencial: cuantificadores acotados o sobre
// clases de caracteres disjuntas del delimitador que sigue.

export const MARCA = '[SECRETO]';

interface Regla {
  nombre: string;
  patron: RegExp;
  reemplazo?: string;
}

const VALOR = String.raw`(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;]+)`;

export const REGLAS: readonly Regla[] = [
  { nombre: 'jwt', patron: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g },
  { nombre: 'cabecera-authorization', patron: /Authorization\s*[:=]\s*(?:Bearer|Basic|Token)[ \t]+[^\s"',;]+/gi },
  { nombre: 'bearer', patron: /\bBearer[ \t]+[^\s"',;]{8,}/g },
  { nombre: 'cabecera-x-api-key', patron: new RegExp(String.raw`x-api-key\s*[:=]\s*${VALOR}`, 'gi') },
  { nombre: 'anthropic-openai', patron: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { nombre: 'github', patron: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { nombre: 'npm', patron: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { nombre: 'stripe', patron: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g },
  { nombre: 'google', patron: /\bAIza[A-Za-z0-9_-]{35}/g },
  { nombre: 'digitalocean', patron: /\bdop_v1_[a-f0-9]{64}/g },
  { nombre: 'sendgrid', patron: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { nombre: 'huggingface', patron: /\bhf_[A-Za-z0-9]{30,}/g },
  { nombre: 'github-fino', patron: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  // Tokens de GitLab: personales, de despliegue, de runner, de disparador, de trabajo, de feed, OAuth…
  { nombre: 'gitlab', patron: /\bgl(?:pat|dt|rt|ptt|cbt|ft|oas|soat)-[A-Za-z0-9_-]{16,}/g },
  { nombre: 'aws', patron: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { nombre: 'slack', patron: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  {
    nombre: 'url-con-credenciales',
    patron: /:\/\/[^\s/@:]+:[^\s/]+@/g,
    reemplazo: `://${MARCA}@`,
  },
  {
    // «mysql -u root -pClave»: la contraseña va pegada a -p (con hasta 5 opciones entre medias).
    nombre: 'mysql-p',
    patron: /(\s-u\s*[^\s-]\S*(?:\s+-(?!p)\S+){0,5}\s+)-p[^\s"';]{4,}/g,
    reemplazo: `$1-p${MARCA}`,
  },
  {
    // «la contraseña es X», «la clave sería X», «la contraseña del servidor de staging es X» o «…: X»
    // (hasta 4 palabras tras de/del/para/en): se conserva la frase y se tapa el valor.
    nombre: 'contrasena-es',
    patron: new RegExp(
      String.raw`((?:contraseña|contrasena|clave|password)(?:\s+(?:de|del|para|en)(?:\s+[^\s:]{1,30}){1,4})?(?:\s+(?:es|era|sería|seria)\s+|\s*:\s*))${VALOR}`,
      'gi',
    ),
    reemplazo: `$1${MARCA}`,
  },
  {
    // «pass» solo como palabra o tras «_» (DB_PASS=…), para no tapar «bypass=true».
    nombre: 'asignacion-generica',
    patron: new RegExp(
      String.raw`(?:secret[_-]?access[_-]?key|secret[_-]?key|password|passwd|(?<![A-Za-z])pass|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|contraseña|contrasena|clave)["']?\s*[=:]\s*${VALOR}`,
      'gi',
    ),
  },
];

const CABECERA_CLAVE = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/y;
const PIE_CLAVE = /-----END [A-Z ]{0,30}PRIVATE KEY-----/y;

/**
 * Tapa claves privadas PEM sin límite de tamaño y en tiempo lineal: localiza la
 * cabecera con indexOf y busca el pie con indexOf. Sin pie (transcript truncado)
 * tapa hasta el final del texto: es preferible tapar de más que filtrar.
 */
function redactarClavesPrivadas(texto: string): string {
  let desde = 0;
  let salida = '';
  for (;;) {
    const inicio = texto.indexOf('-----BEGIN ', desde);
    if (inicio === -1) break;
    CABECERA_CLAVE.lastIndex = inicio;
    const cab = CABECERA_CLAVE.exec(texto);
    if (!cab) {
      salida += texto.slice(desde, inicio + 1);
      desde = inicio + 1;
      continue;
    }
    salida += texto.slice(desde, inicio) + MARCA;
    let fin = texto.length;
    let busca = inicio + cab[0].length;
    for (;;) {
      const pos = texto.indexOf('-----END ', busca);
      if (pos === -1) break;
      PIE_CLAVE.lastIndex = pos;
      const pie = PIE_CLAVE.exec(texto);
      if (pie) {
        fin = pos + pie[0].length;
        break;
      }
      busca = pos + 1;
    }
    desde = fin;
  }
  return salida + texto.slice(desde);
}

/** Sustituye cada secreto detectado por `[SECRETO]`. */
export function redactar(texto: string): string {
  let salida = redactarClavesPrivadas(texto);
  for (const regla of REGLAS) {
    salida = salida.replace(regla.patron, regla.reemplazo ?? MARCA);
  }
  return salida;
}
