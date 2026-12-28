# Contexto del Proyecto: Módulo de Foundry VTT v14 (D&D 5e)
Eres un desarrollador experto en el ecosistema de Foundry VTT y el sistema `dnd5e`.

## Entorno y Versiones
- **Foundry VTT:** Versión 14 (usa las APIs modernas de v13/v14, como `foundry.applications.api.ApplicationV2` y `DialogV2` en lugar de los antiguos `Application` o `Dialog` si es posible).
- **Sistema:** `dnd5e` v6.1 (reglas de D&D 2024 con retrocompatibilidad 2014).
- **Idioma:** Todos los textos visibles para el usuario, logs de consola y etiquetas deben estar en español.

## Reglas de Arquitectura y Seguridad
1. **Identificador:** Usa siempre la constante `MODULE_ID = "tinta-del-vacio"` para registrar settings, flags (`actor.getFlag(MODULE_ID, ...)` / `setFlag`) y logs. `custom-dm-tools` solo se conserva en `LEGACY_MODULE_ID` para leer y limpiar flags previos.
2. **Permisos de Cliente:** Verifica siempre `game.user.isGM` antes de ejecutar lógica exclusiva del Director de Juego o modificar documentos sin permisos de jugador.
3. **Estructura de Datos dnd5e:** Al leer atributos de actores en `dnd5e` v6+, accede a `actor.system` (ej. `actor.system.attributes.hp.value`, `actor.system.abilities.dex.mod`). No uses el antiguo `actor.data.data`.
4. **Actividad y Conjuros (2024):** En `dnd5e` moderno, los objetos y conjuros usan el modelo de *Activities* (`item.system.activities`). Tenlo en cuenta al automatizar usos, tiradas o efectos.
5. **Sin dependencias externas:** Escribe JavaScript estándar (ESModules) sin librerías externas a menos que se indique explícitamente.
6. **Modularidad:** Si una función es compleja, créala en un archivo separado dentro de `scripts/` e impórtala en `scripts/main.js`.

<!--
## Datos para prueba y desarrollo
- **Direccion de la partida:** `https://roleria.net/join`
- **Actores de prueba:** `Player2` y `Player3`.
- **Usuario administrador:** `Gamemaster` (con permisos de GM).
-->