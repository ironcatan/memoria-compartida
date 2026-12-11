<p align="center">
  <img src="https://raw.githubusercontent.com/ironcatan/memoria-compartida/main/docs/img/cabecera.jpg" alt="Memoria compartida para Claude Code" width="100%">
</p>

# memoria-compartida

Memoria por proyecto para Claude Code. Lo que un agente aprende en un proyecto (decisiones, causas de errores,
convenciones) se guarda como nota y vuelve a estar disponible en las sesiones siguientes, tuyas y de tus compañeros.

**Sin ningún modelo aparte**: quien decide qué guardar es el propio agente de Claude Code, por MCP.

Solo hace falta este **plugin**. Eliges dónde se guardan las notas:

| | Modo local | Modo equipo |
|---|---|---|
| Dónde | Un archivo en tu equipo; el propio plugin lo gestiona | Un servidor compartido que administra alguien de tu equipo |
| Quién ve las notas | Solo tú | Todos los compañeros con acceso |
| Qué necesitas | Nada más | La URL del servidor y tu token personal |

Los pasos son tres: instalar el plugin, elegir el modo y activar la memoria en cada proyecto.

¿Quieres una presentación breve para compartir? Descarga el [panfleto en PDF](docs/panfleto.pdf).

## Requisitos

- Claude Code 2.1.275 o posterior.
- **Node 24 o posterior** en el `PATH` (el plugin es TypeScript que Node ejecuta directamente; no necesita `npm`).

## 1. Instala el plugin

```bash
claude plugin marketplace add ironcatan/memoria-compartida
claude plugin install memoria@memoria-compartida
```

## 2. Elige el modo

### Opción A: modo local (por defecto)

No hay que hacer nada: sin token, el plugin guarda las notas en `~/.local/share/memoria-compartida/memoria.db`, sin servidor
ni Docker. Las notas se firman con tu usuario del sistema.

### Opción B: modo equipo

Quien administra el servidor de tu equipo te da su **URL** y tu **token personal**. En Claude Code, ejecuta
`/plugin configure memoria@memoria-compartida` y pon los dos. El token se guarda en el almacén seguro del sistema, no
en un archivo del proyecto.

### Opción C: servidor propio en Docker

Si quieres además la página web para ver las notas, arranca el servidor en tu máquina:

```bash
docker run -d --name memoria --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v memoria-datos:/data \
  ghcr.io/ironcatan/memoria-compartida
docker exec memoria cat /data/token-inicial.txt   # tu token: cópialo
docker exec memoria rm /data/token-inicial.txt
```

En `/plugin configure memoria@memoria-compartida` deja la URL que viene (`http://127.0.0.1:8787`) y pega el token.
Las notas del modo local no pasan solas al servidor: son bases distintas.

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
- Se **tapan secretos** (tokens, claves) en todo lo que se escribe, en los dos modos.

| Herramienta | Para qué |
|---|---|
| `memoria_buscar` | Búsqueda de texto completo por raíz de palabra (`servidor` encuentra `servidores`, `configurar` encuentra `configuración`); devuelve un índice compacto. |
| `memoria_listar` | Lista las notas del proyecto. |
| `memoria_obtener` | Contenido completo de una nota. |
| `memoria_guardar` | Crea una nota (el agente indica el modelo que la escribe; la web lo muestra). |
| `memoria_actualizar` | Corrige una nota existente en vez de duplicarla. |
| `memoria_borrar` | Borra una nota. |

### Ver las notas en el navegador

El servidor trae una página en `/ui` (con la opción C, <http://127.0.0.1:8787/ui>): entras con tu
token (con una casilla para recordarlo 30 días en ese navegador), eliges proyecto y ves, buscas y filtras sus notas, y puedes editarlas o borrarlas. En modo local no hay página: pide al agente que liste o
busque en la memoria.

## Actualizar

```bash
claude plugin marketplace update memoria-compartida
claude plugin update memoria@memoria-compartida
docker pull ghcr.io/ironcatan/memoria-compartida   # solo con la opción C: después, recrea el contenedor
```

Con el modo equipo, al empezar la sesión el plugin te avisa si tu versión es anterior a la del servidor.

## Problemas frecuentes

| Síntoma | Causa y arreglo |
|---|---|
| «falta tu token» al empezar | Hay una URL de servidor sin token: `/plugin configure memoria@memoria-compartida` y pon el token, o deja la URL vacía para el modo local. |
| «el servidor rechaza tu token» | Token mal copiado o revocado. Con la opción C, si lo has perdido, recrea el contenedor añadiendo `-e MEMORIA_TOKENS=yo:$(openssl rand -hex 24)` y usa ese token; las notas se conservan. |
| «Tu token no tiene acceso al proyecto…» | El token está limitado a otros proyectos: pide a quien administra el servidor que añada este. |
| «el servidor no responde» | Con la opción C, `docker ps` y `docker start memoria`. El plugin reintenta solo cada 30 s. |
| No pasa nada en un proyecto | Falta el `.memoria.json` (`/memoria:activar`) o hay que reiniciar Claude Code tras configurar el plugin (URL o token). |
| «la memoria local no se pudo abrir» | Revisa los permisos de `~/.local/share/memoria-compartida/`. |
| El hook no hace nada | `node -v` debe ser 24 o posterior. |

## Límites que conviene conocer

- Por defecto, un token válido lee, escribe y borra las notas de **todos** los proyectos del servidor: usa un servidor
  por grupo de confianza. Un servidor con panel de administración puede limitar un token a proyectos concretos; la
  imagen pública no lo incluye.
- Fuera de tu máquina, el servidor debe ir detrás de HTTPS: el token viaja en una cabecera.
- Tras 20 intentos con un token incorrecto desde una misma dirección, el servidor la rechaza durante 15 minutos.

## Licencia

[MIT](LICENSE). Cubre el contenido de este repositorio (el plugin).
