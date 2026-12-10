<p align="center">
  <img src="https://raw.githubusercontent.com/ironcatan/memoria-compartida/main/docs/img/cabecera.jpg" alt="Memoria compartida para Claude Code" width="100%">
</p>

# memoria-compartida

Memoria por proyecto para Claude Code. Lo que un agente aprende en un proyecto (decisiones, causas de errores,
convenciones) se guarda como nota y vuelve a estar disponible en las sesiones siguientes, tuyas y de tus compañeros.

**Sin ningún modelo aparte**: quien decide qué guardar es el propio agente de Claude Code, por MCP.

Hacen falta dos cosas: este **plugin**, que se instala en Claude Code, y un **servidor** que guarda las notas.
Eliges dónde corre el servidor:

| | Modo local | Modo equipo |
|---|---|---|
| Servidor | Un contenedor Docker en tu máquina | Uno compartido que administra alguien de tu equipo |
| Quién ve las notas | Solo tú | Todos los compañeros con acceso |
| Qué necesitas | Docker | La URL del servidor y tu token personal |

Los pasos son tres: instalar el plugin, conectar con el servidor y activar la memoria en cada proyecto.

## Requisitos

- Claude Code 2.1.275 o posterior.
- **Node 24 o posterior** en el `PATH` (el plugin es TypeScript que Node ejecuta directamente; no necesita `npm`).
- Docker, solo para el modo local.

## 1. Instala el plugin

```bash
claude plugin marketplace add ironcatan/memoria-compartida
claude plugin install memoria@memoria-compartida
```

## 2. Conecta con el servidor

### Opción A: modo local

Arranca el servidor; escucha solo en tu máquina y guarda las notas en un volumen de Docker:

```bash
docker run -d --name memoria --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v memoria-datos:/data \
  ghcr.io/ironcatan/memoria-compartida
```

En el primer arranque crea tu token y lo deja en un archivo. Muéstralo y cópialo:

```bash
docker exec memoria cat /data/token-inicial.txt
```

En Claude Code, ejecuta `/plugin configure memoria@memoria-compartida`. La URL ya viene puesta
(`http://127.0.0.1:8787`); pega el token. Después borra el archivo:

```bash
docker exec memoria rm /data/token-inicial.txt
```

### Opción B: modo equipo

Quien administra el servidor de tu equipo te da su **URL** y tu **token personal**. En Claude Code, ejecuta
`/plugin configure memoria@memoria-compartida` y pon los dos.

En ambos modos el token se guarda en el almacén seguro del sistema, no en un archivo del proyecto.

## 3. Activa la memoria en cada proyecto

Al abrir Claude Code en un repositorio con remoto `origin` que aún no la usa, el agente te pregunta si quieres activarla; si contestas que sí, lo hace él. Con «no» no vuelve a preguntar en ese proyecto. También puedes hacerlo a mano, dentro del proyecto:

```
/memoria:activar
```

Crea un archivo `.memoria.json` con el identificador del proyecto, sacado del remoto `origin` de git. Después:

1. Súbelo al repositorio, para que tus compañeros usen la misma memoria.
2. Las herramientas de memoria aparecen solas en unos segundos; no hace falta reiniciar Claude Code.

Un proyecto sin ese archivo no usa la memoria: ni se lee ni se escribe nada. Para dejar de usarla, bórralo.

Para comprobar que funciona, pide al agente «lista la memoria del proyecto».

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
| No pasa nada en un proyecto | Falta el `.memoria.json` (`/memoria:activar`) o hay que reiniciar Claude Code tras configurar el plugin (URL o token). |
| El hook no hace nada | `node -v` debe ser 24 o posterior. |

## Límites que conviene conocer

- Cualquier token válido de un servidor lee, escribe y borra las notas de **todos** sus proyectos: usa un servidor por
  grupo de confianza.
- Fuera de tu máquina, el servidor debe ir detrás de HTTPS: el token viaja en una cabecera.
- Tras 20 intentos con un token incorrecto desde una misma dirección, el servidor la rechaza durante 15 minutos.

## Licencia

[MIT](LICENSE). Cubre el contenido de este repositorio (el plugin).
