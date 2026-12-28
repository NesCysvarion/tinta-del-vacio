import { registrarAutomatizacionArtefactos } from "./artefactos.js";

const MODULE_ID = "tinta-del-vacio";
const LEGACY_MODULE_ID = "custom-dm-tools";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Inicializando módulo a medida`);
});

Hooks.once("ready", () => {
  if (!game.modules.get(MODULE_ID)) return;

  registrarAutomatizacionArtefactos(MODULE_ID, LEGACY_MODULE_ID);
  game.modules.get(MODULE_ID).api = {
    registrarAutomatizacionArtefactos
  };
  console.log(`${MODULE_ID} | Listo en partida`);
});
