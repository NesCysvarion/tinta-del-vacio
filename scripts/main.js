const MODULE_ID = "tinta-del-vacio";
const LEGACY_MODULE_ID = "custom-dm-tools";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Inicializando módulo a medida`);
});

Hooks.once("ready", () => {
  if (!game.modules.get(MODULE_ID)) return;

  game.modules.get(MODULE_ID).api = {
    activarQuiebreDeLaLey
  };
  console.log(`${MODULE_ID} | Listo en partida`);
});

function esQuiebreDeLaLey(item) {
  return item?.flags?.[MODULE_ID]?.objectId === "quiebre-de-la-ley"
    || item?.flags?.[LEGACY_MODULE_ID]?.objectId === "quiebre-de-la-ley";
}

const activacionesEnProceso = new Set();

async function activarQuiebreDeLaLey(actor) {
  if (!actor) throw new Error("No se ha proporcionado un actor.");
  if (!game.user.isGM) throw new Error("Solo el Director de Juego puede activar este artefacto.");
  if (activacionesEnProceso.has(actor.id)) return;
  activacionesEnProceso.add(actor.id);

  try {
    const guardado = await actor.rollAbilitySave("con", {
      targetValue: 12,
      chatMessage: true
    });

    const tiradas = guardado?.rolls ?? guardado?.dice ?? [];
    const total = Number(guardado?.total ?? tiradas[0]?.total);
    const aprobado = Number.isFinite(total) && total >= 12;

    if (!aprobado) {
      const tiradaDaño = await new Roll("1d8").evaluate();
      await tiradaDaño.toMessage({
        speaker: ChatMessage.getSpeaker({ actor }),
        flavor: "Daño por el fracaso al resistir Quiebre de la Ley"
      });

      if (typeof actor.applyDamage === "function") {
        await actor.applyDamage(tiradaDaño.total, 1);
      } else {
        const hp = actor.system?.attributes?.hp?.value;
        if (Number.isFinite(hp)) {
          await actor.update({
            "system.attributes.hp.value": Math.max(0, hp - tiradaDaño.total)
          });
        }
      }

      await actor.setFlag(MODULE_ID, "ataquesAutomaticosContraPortador", {
        activo: true,
        hastaTurnoDeActor: actor.id
      });
    }

    await actor.setFlag(MODULE_ID, "proximoAtaqueAutomatico", {
      activo: true,
      critico: true
    });

    await ChatMessage.create({
      content: aprobado
        ? "<p><strong>Salvación superada:</strong> no recibe daño ni vulnerabilidad a ataques.</p><p>Su próximo ataque es automático y crítico.</p>"
        : "<p><strong>Salvación fallida:</strong> recibe el daño indicado.</p><p>Hasta su próximo turno, todos los ataques contra él son automáticos. Su próximo ataque es automático y crítico.</p>",
      speaker: ChatMessage.getSpeaker({ actor })
    });
  } finally {
    setTimeout(() => activacionesEnProceso.delete(actor.id), 1000);
  }
}

Hooks.on("dnd5e.postActivityUsage", (activity, item, usage) => {
  if (game.user.isGM && esQuiebreDeLaLey(item)) {
    activarQuiebreDeLaLey(item.actor).catch(error => {
      console.error(`${MODULE_ID} | No se pudo activar Quiebre de la Ley`, error);
    });
  }
});

Hooks.on("dnd5e.postUseItem", (item, config, options) => {
  if (game.user.isGM && esQuiebreDeLaLey(item)) {
    activarQuiebreDeLaLey(item.actor).catch(error => {
      console.error(`${MODULE_ID} | No se pudo activar Quiebre de la Ley`, error);
    });
  }
});

function convertirAtaqueEnAutomaticoYCritico(roll) {
  if (!roll) return;

  const dado = roll.dice?.find(die => die.faces === 20) ?? roll.terms?.find(term => term.faces === 20);
  const resultado = dado?.results?.find(result => result.active !== false) ?? dado?.results?.[0];

  if (resultado) {
    resultado.result = 20;
  }
  if (dado?.options) {
    dado.options.critical = 20;
  }
  if (roll.options) {
    roll.options.critical = 20;
  }
  roll._total = 20;
  roll.total = 20;
}

Hooks.on("dnd5e.rollAttack", async (item, roll) => {
  const actor = item?.actor;
  if (!actor) return;

  const siguienteAtaque = actor.getFlag(MODULE_ID, "proximoAtaqueAutomatico")
    ?? actor.getFlag(LEGACY_MODULE_ID, "proximoAtaqueAutomatico");
  if (siguienteAtaque?.activo) {
    convertirAtaqueEnAutomaticoYCritico(roll);
    await Promise.all([
      actor.unsetFlag(MODULE_ID, "proximoAtaqueAutomatico"),
      actor.unsetFlag(LEGACY_MODULE_ID, "proximoAtaqueAutomatico")
    ]);
    return;
  }

  const objetivos = [...(game.user.targets ?? [])];
  for (const token of objetivos) {
    const objetivo = token.actor;
    const vulnerabilidad = objetivo?.getFlag(MODULE_ID, "ataquesAutomaticosContraPortador")
      ?? objetivo?.getFlag(LEGACY_MODULE_ID, "ataquesAutomaticosContraPortador");
    if (!vulnerabilidad?.activo) continue;
    convertirAtaqueEnAutomaticoYCritico(roll);
  }
});

Hooks.on("combatTurn", async (combat, combatant) => {
  const actor = combatant?.actor;
  if (!actor) return;

  const vulnerability = actor.getFlag(MODULE_ID, "ataquesAutomaticosContraPortador")
    ?? actor.getFlag(LEGACY_MODULE_ID, "ataquesAutomaticosContraPortador");
  if (vulnerability?.activo && vulnerability.hastaTurnoDeActor === actor.id) {
    await Promise.all([
      actor.unsetFlag(MODULE_ID, "ataquesAutomaticosContraPortador"),
      actor.unsetFlag(LEGACY_MODULE_ID, "ataquesAutomaticosContraPortador")
    ]);
  }
});