const MODULE_ID = "custom-dm-tools";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Inicializando módulo a medida`);
});

Hooks.once("ready", () => {
  // Exponer funciones globales para poder llamarlas desde Macros si hace falta
  game.modules.get(MODULE_ID).api = {
    // Aquí la IA irá añadiendo funciones reutilizables
  };
  console.log(`${MODULE_ID} | Listo en partida`);
});