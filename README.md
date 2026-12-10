<p align="center">
  <img src="docs/img/cabecera.jpg" alt="Memoria compartida para Claude Code" width="100%">
</p>

# memoria-compartida

Memoria por proyecto para Claude Code. Lo que un agente aprende en un proyecto (decisiones, causas de errores,
convenciones) se guarda como nota y vuelve a estar disponible en las sesiones siguientes, tuyas y de tus compañeros.

**Sin ningún modelo aparte**: quien decide qué guardar es el propio agente de Claude Code, por MCP.

Este repositorio contiene el **plugin de Claude Code**. El servidor que guarda las notas se ejecuta aparte: en tu
equipo con Docker (modo local) o en un servidor de tu equipo (modo equipo).

## Requisitos

- Claude Code 2.1.275 o posterior.
- **Node 24 o posterior** en el `PATH` (el plugin es TypeScript que Node ejecuta directamente; no necesita `npm`).
- Docker, solo para el modo local.

## 1. Instala el plugin

```bash
claude plugin marketplace add ironcatan/memoria-compartida
claude plugin install memoria@memoria-compartida
```

## 2. Elige dónde se guardan las notas

### Modo local (tu equipo)

Arranca el servidor; escucha solo en tu máquina y guarda las notas en un volumen de Docker:

```bash
docker run -d --name memoria --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v memoria-datos:/data \
  ghcr.io/ironcatan/memoria-compartida
```

En el primer arranque crea un token y lo deja en un archivo. Cópialo y bórralo:

```bash
docker exec memoria cat /data/token-inicial.txt
docker exec memoria rm /data/token-inicial.txt
```

En Claude Code, `/plugin configure memoria@memoria-compartida`: la URL ya viene puesta (`http://127.0.0.1:8787`);
pega el token.

### Modo equipo (servidor compartido)

Quien administra el servidor de tu equipo te da su **URL** y tu **token personal**. Ponlos en
`/plugin configure memoria@memoria-compartida`. El token se guarda en el almacén seguro del sistema.

## 3. Activa la memoria en cada proyecto

Dentro del proyecto, en Claude Code:

```
/memoria:activar
```

Crea un `.memoria.json` (`{"proyecto": "host/ruta"}`, sacado del remoto `origin`). Súbelo al repositorio para que
tus compañeros usen la misma memoria y reinicia Claude Code. Un proyecto sin ese archivo no usa la memoria: ni se lee
ni se escribe nada.

## Cómo funciona

- **Al empezar una sesión**, el plugin inyecta un protocolo corto (qué guardar, qué no, buscar antes de escribir) y
  los títulos de las notas recientes del proyecto.
- **Durante la sesión**, el agente busca y guarda por MCP cuando procede. Si guarda algo, termina su respuesta con
  «Guardado en memoria: <título>».
- **Tras 15 minutos sin guardar**, se le recuerda (como mucho cada 15 minutos).
- El servidor **tapa secretos** (tokens, claves) en todo lo que se escribe.

| Herramienta | Para qué |
|---|---|
| `memoria_buscar` | Búsqueda de texto completo; devuelve un índice compacto. |
| `memoria_listar` | Lista las notas del proyecto. |
| `memoria_obtener` | Contenido completo de una nota. |
| `memoria_guardar` | Crea una nota. |
| `memoria_actualizar` | Corrige una nota existente en vez de duplicarla. |
| `memoria_borrar` | Borra una nota. |

### Ver las notas en el navegador

El servidor trae una página de solo lectura en `/ui` (en modo local, <http://127.0.0.1:8787/ui>): entras con tu token,
eliges proyecto y ves, buscas y filtras sus notas.

## Actualizar

```bash
claude plugin marketplace update memoria-compartida
claude plugin update memoria@memoria-compartida
docker pull ghcr.io/ironcatan/memoria-compartida   # modo local: después, recrea el contenedor
```

## Problemas frecuentes

| Síntoma | Causa y arreglo |
|---|---|
| «falta tu token» al empezar | El plugin está sin configurar: `/plugin configure memoria@memoria-compartida`. |
| «el servidor rechaza tu token» | Token mal copiado o revocado. En modo local, si lo has perdido, recrea el contenedor añadiendo `-e MEMORIA_TOKENS=yo:$(openssl rand -hex 24)` y usa ese token; las notas se conservan. |
| «el servidor no responde» | En modo local, `docker ps` y `docker start memoria`. El plugin reintenta solo cada 30 s. |
| No pasa nada en un proyecto | Falta el `.memoria.json` (`/memoria:activar`) o no has reiniciado Claude Code. |
| El hook no hace nada | `node -v` debe ser 24 o posterior. |

## Límites que conviene conocer

- Cualquier token válido de un servidor lee, escribe y borra las notas de **todos** sus proyectos: usa un servidor por
  grupo de confianza.
- Fuera de tu máquina, el servidor debe ir detrás de HTTPS: el token viaja en una cabecera.
- Tras 20 intentos con un token incorrecto desde una misma dirección, el servidor la rechaza durante 15 minutos.

## Licencia

[MIT](LICENSE). Cubre el contenido de este repositorio (el plugin).
