const MOD_ID = "tinta-del-vacio";
const USOS_EN_CURSO = new Set();
const DAÑO_PENDIENTE = new Map();

const IDS_ARTEFACTOS = new Set([
  "quiebre-de-la-ley",
  "baluarte-del-martir",
  "resonancia-arcana",
  "paso-esteril",
  "geometria-singular"
]);

const CLAVES_TEMPORALES = [
  "proximoCriticoPsiquico",
  "ataquesConVentaja",
  "inmovilizado",
  "ensordecido",
  "sinVozNiSoulTokens",
  "soloTrucos",
  "desventajaSiguienteSalvacion",
  "ignorarCoberturaSiguienteTirada",
  "anularSiguienteDaño",
  "intangible",
  "mutarSiguienteEvocacion",
  "mejoraSiguienteEvocacion",
  "baluarteSiguienteDaño"
];

export function registrarAutomatizacionArtefactos(moduleId = MOD_ID, legacyModuleId = "custom-dm-tools") {
  limpiarBanderasQuiebreAntiguas(moduleId, legacyModuleId).catch(error => {
    console.error(`${moduleId} | No se pudieron limpiar las banderas antiguas de Quiebre`, error);
  });

  Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
    const item = activity?.item;
    const actor = item?.actor;
    const objectId = item?.flags?.[moduleId]?.objectId
      ?? item?.flags?.[legacyModuleId]?.objectId;

    if (IDS_ARTEFACTOS.has(objectId)) {
      if (!actor || (!game.user.isGM && !actor.isOwner)) return;
      if (USOS_EN_CURSO.has(item.uuid)) return;
      USOS_EN_CURSO.add(item.uuid);

      resolverArtefacto(activity, results, objectId, moduleId)
        .catch(error => {
          console.error(`${moduleId} | No se pudo resolver ${item.name}`, error);
          ui.notifications.error(`No se pudo resolver ${item.name}: ${error.message}`);
        })
        .finally(() => USOS_EN_CURSO.delete(item.uuid));
      return;
    }

    if (item?.type === "spell" && actor && (game.user.isGM || actor.isOwner)) {
      completarMejoraDeConjuro(actor, item, moduleId).catch(error => {
        console.error(`${moduleId} | No se pudo completar la mejora del conjuro`, error);
        ui.notifications.error("No se pudo completar la mejora del conjuro.");
      });
    }
  });

  Hooks.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig, messageConfig) => {
    const item = activity?.item;
    const actor = item?.actor;
    if (!actor) return;

    if (actor.getFlag(moduleId, "soloTrucos") && item.type === "spell" && Number(item.system.level) > 0) {
      ui.notifications.warn("Paso Estéril solo permite lanzar trucos hasta el final de tu siguiente turno.");
      return false;
    }

    if (actor.getFlag(moduleId, "sinVozNiSoulTokens") && normalizar(item.name).includes("soul token")) {
      ui.notifications.warn("No puedes gastar Soul Tokens hasta el final de tu siguiente turno.");
      return false;
    }

    if (item.type !== "spell" || !esEvocacion(item)) return;

    const mejora = actor.getFlag(moduleId, "mejoraSiguienteEvocacion");
    if (!mejora) return;
    aplicarGeometria(activity, mejora, messageConfig, moduleId).catch(error => {
      console.error(`${moduleId} | No se pudo preparar Geometría Singular`, error);
      ui.notifications.error("No se pudo preparar Geometría Singular.");
    });
  });

  Hooks.on("dnd5e.preRollAttack", config => {
    const activity = config?.subject;
    const atacante = activity?.actor;
    if (!atacante) return;

    if (atacante.getFlag(moduleId, "proximoCriticoPsiquico") && esDagaPsiquica(activity.item)) {
      for (const roll of config.rolls ?? []) {
        roll.options ??= {};
        roll.options.minimum = 20;
        roll.options.maximum = 20;
      }
    }

    const objetivos = [...(game.user.targets ?? [])];
    if (objetivos.some(token => token.actor?.getFlag(moduleId, "ataquesConVentaja"))) {
      config.advantage = true;
    }
    if (objetivos.length === 1) {
      const objetivo = objetivos[0].actor;
      if (objetivo?.getFlag(moduleId, "ignorarCoberturaSiguienteTirada")
        && objetivo.coverBonus && Number.isFinite(config.target)) {
        config.target = Math.max(0, config.target - objetivo.coverBonus);
      }
    }
  });

  Hooks.on("dnd5e.postRollAttack", (rolls, { subject } = {}) => {
    const actor = subject?.actor;
    if (actor && esDagaPsiquica(subject.item) && actor.getFlag(moduleId, "proximoCriticoPsiquico")) {
      quitarBandera(actor, "proximoCriticoPsiquico", moduleId);
    }
    for (const token of game.user.targets ?? []) {
      if (token.actor?.getFlag(moduleId, "ignorarCoberturaSiguienteTirada")) {
        quitarBandera(token.actor, "ignorarCoberturaSiguienteTirada", moduleId);
      }
    }
  });

  Hooks.on("dnd5e.preRollSavingThrow", config => {
    const actor = config?.subject;
    if (!actor) return;

    const desventaja = actor.getFlag(moduleId, "desventajaSiguienteSalvacion");
    const sinCobertura = actor.getFlag(moduleId, "ignorarCoberturaSiguienteTirada");
    if (desventaja) config.disadvantage = true;
    if (sinCobertura && config.ability === "dex" && actor.coverBonus) {
      for (const roll of config.rolls ?? []) {
        if (Number.isFinite(roll.options?.target)) roll.options.target -= actor.coverBonus;
      }
    }

    if (desventaja) quitarBandera(actor, "desventajaSiguienteSalvacion", moduleId);
    if (sinCobertura) quitarBandera(actor, "ignorarCoberturaSiguienteTirada", moduleId);
  });

  Hooks.on("dnd5e.preRollDamage", (config, dialog, message) => {
    const activity = config?.subject;
    const actor = activity?.actor;
    const item = activity?.item;
    if (!actor || item?.type !== "spell" || !esEvocacion(item)) return;

    const mutacion = actor.getFlag(moduleId, "mutarSiguienteEvocacion");
    if (!mutacion) return;
    for (const roll of config.rolls ?? []) {
      roll.options ??= {};
      roll.options.type = mutacion.tipo;
      roll.options.types = [mutacion.tipo];
    }
    agregarMarcaMensaje(message, moduleId, { ignorarResistenciasEInmunidades: true });
  });

  Hooks.on("dnd5e.rollDamage", (rolls, { subject } = {}) => {
    const actor = subject?.actor;
    if (actor?.getFlag(moduleId, "mutarSiguienteEvocacion")) {
      quitarBandera(actor, "mutarSiguienteEvocacion", moduleId);
    }
  });

  Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options = {}) => {
    if (!actor || !puedeModificar(actor)) return;
    if (!damages.some(damage => damage.type !== "healing" && damage.type !== "temphp")) return;

    const dañoIntangible = actor.getFlag(moduleId, "anularSiguienteDaño");
    if (dañoIntangible && fuenteCoincide(dañoIntangible, options)) {
      for (const damage of damages) {
        if (damage.type !== "healing" && damage.type !== "temphp") damage.value = 0;
      }
      quitarBandera(actor, "anularSiguienteDaño", moduleId);
      return;
    }

    const baluarte = actor.getFlag(moduleId, "baluarteSiguienteDaño");
    if (baluarte?.modo === "bastion") {
      for (const damage of damages) {
        if (damage.type !== "healing" && damage.type !== "temphp") {
          damage.value = Math.floor(damage.value / 2);
        }
      }
      quitarBandera(actor, "baluarteSiguienteDaño", moduleId);
      return;
    }

    if (baluarte?.modo === "castigo") {
      const totalOriginal = damages.reduce((total, damage) => {
        return damage.type === "healing" || damage.type === "temphp"
          ? total
          : total + Math.max(0, Number(damage.value) || 0);
      }, 0);
      if (totalOriginal > 0) DAÑO_PENDIENTE.set(actor.uuid, { ...baluarte, totalOriginal });
      quitarBandera(actor, "baluarteSiguienteDaño", moduleId);
      return;
    }

    const marca = options.originatingMessage?.flags?.[moduleId]
      ?? options.origin?.flags?.[moduleId];
    if (marca?.ignorarResistenciasEInmunidades) {
      if (options.ignore !== true) {
        options.ignore = {
          ...(typeof options.ignore === "object" ? options.ignore : {}),
          resistance: true,
          immunity: true
        };
      }
    }
  });

  Hooks.on("dnd5e.applyDamage", actor => {
    const contraataque = DAÑO_PENDIENTE.get(actor?.uuid);
    if (!contraataque) return;
    DAÑO_PENDIENTE.delete(actor.uuid);

    ejecutarContraataque(actor, contraataque, moduleId).catch(error => {
      console.error(`${moduleId} | No se pudo resolver Castigo del Vacío`, error);
      ui.notifications.error("No se pudo resolver Castigo del Vacío.");
    });
  });

  Hooks.on("updateCombat", (combat, changes) => {
    const tarea = changes.active === false
      ? limpiarDuracionesDeCombate(combat, moduleId)
      : ("turn" in changes || "round" in changes)
        ? actualizarDuracionesDeTurno(combat, moduleId)
        : null;
    tarea?.catch(error => {
      console.error(`${moduleId} | No se pudieron actualizar los efectos temporales`, error);
    });
  });
}

async function resolverArtefacto(activity, results, objectId, moduleId) {
  const actor = activity.item.actor;
  const contexto = await elegirEfecto(objectId, actor, moduleId);
  if (!contexto) {
    await devolverUso(activity, results);
    return;
  }

  const destino = objectId === "baluarte-del-martir"
    ? await prepararBaluarte(actor, contexto)
    : null;
  if (objectId === "baluarte-del-martir" && !destino) {
    await devolverUso(activity, results);
    return;
  }

  const superada = await tirarSalvacion(actor);
  if (superada === null) {
    await devolverUso(activity, results);
    return;
  }

  if (destino?.token) await destino.token.document.update({ x: destino.x, y: destino.y });
  if (!superada) {
    await aplicarDañoDeDadoDeGolpe(actor);
    await aplicarConsecuenciaDeFallo(actor, objectId, moduleId);
  }

  await aplicarEfecto(actor, objectId, contexto, moduleId);
  await crearMensajeActivacion(actor, objectId, superada, moduleId);
}

async function elegirEfecto(objectId, actor, moduleId) {
  switch (objectId) {
    case "baluarte-del-martir": {
      const modo = await elegir("Baluarte del mártir", [
        ["bastion", "Bastión"],
        ["castigo", "Castigo del Vacío"]
      ]);
      if (!modo) return null;
      const aliado = await elegirAliado(actor, 30, "Elige al aliado que recibe el ataque o daño.");
      if (!aliado) return null;

      const contexto = { modo, aliado };
      if (modo === "castigo") {
        const tokenAtacante = await elegirAtacante(aliado, actor);
        if (!tokenAtacante) return null;
        const tipo = await elegir("Tipo de daño de Castigo del Vacío", [
          ["force", "Fuerza"],
          ["psychic", "Psíquico"]
        ]);
        if (!tipo) return null;
        contexto.tokenAtacante = tokenAtacante;
        contexto.tipo = tipo;
      }
      return contexto;
    }

    case "resonancia-arcana": {
      const opcion = await elegir("Resonancia Arcana", [
        ["sifon", "Sifón de Energía"],
        ["mutacion", "Mutación de Fuerza"]
      ]);
      if (!opcion) return null;
      if (opcion === "sifon") {
        const pact = actor.system.spells?.pact;
        if (!pact || pact.value >= pact.max) {
          ui.notifications.warn("No tienes un espacio del Pacto Mágico que puedas recuperar.");
          return null;
        }
        return { opcion };
      }
      const tipo = await elegir("Tipo de daño de Mutación de Fuerza", [
        ["force", "Fuerza"],
        ["psychic", "Psíquico"]
      ]);
      return tipo ? { opcion, tipo } : null;
    }

    case "geometria-singular": {
      const opcion = await elegir("Geometría Singular", [
        ["focal", "Inversión Focal"],
        ["vector-rango", "Duplicar alcance"],
        ["vector-area", "Duplicar área"],
        ["vector-cobertura", "Ignorar coberturas"]
      ]);
      return opcion ? { opcion } : null;
    }

    case "paso-esteril": {
      const posiblesFuentes = [...(game.user.targets ?? [])].filter(token => {
        return token.actor && token.actor.id !== actor.id;
      });
      if (!posiblesFuentes.length) return {};
      const fuenteId = await elegirToken("Elige la fuente del ataque que Paso Estéril va a anular.", posiblesFuentes);
      const fuente = posiblesFuentes.find(token => token.id === fuenteId);
      return fuente ? { fuenteActorId: fuente.actor.id } : null;
    }

    default:
      return {};
  }
}

async function aplicarConsecuenciaDeFallo(actor, objectId, moduleId) {
  switch (objectId) {
    case "quiebre-de-la-ley":
      await ponerBanderaTemporal(actor, "ataquesConVentaja", {}, "inicio", moduleId);
      break;
    case "baluarte-del-martir":
      await ponerBanderaTemporal(actor, "inmovilizado", {}, "fin", moduleId);
      await crearEfecto(actor, "Inmovilizado por Baluarte del mártir", [], cambiosVelocidadCero(actor), "inmovilizado", moduleId);
      break;
    case "resonancia-arcana":
      await ponerBanderaTemporal(actor, "ensordecido", {}, "fin", moduleId);
      await crearEfecto(actor, "Ensordecido por Resonancia Arcana", ["deafened"], [], "ensordecido", moduleId);
      break;
    case "paso-esteril":
      await ponerBanderaTemporal(actor, "sinVozNiSoulTokens", {}, "fin", moduleId);
      break;
    case "geometria-singular":
      await ponerBanderaTemporal(actor, "soloTrucos", {}, "fin", moduleId);
      break;
  }
}

async function aplicarEfecto(actor, objectId, contexto, moduleId) {
  switch (objectId) {
    case "quiebre-de-la-ley":
      await ponerBanderaTemporal(actor, "proximoCriticoPsiquico", {}, "inicio", moduleId);
      break;
    case "baluarte-del-martir": {
      const actorAliado = contexto.aliado.actor;
      exigirPermiso(actorAliado);
      await ponerBanderaTemporal(actorAliado, "baluarteSiguienteDaño", {
        modo: contexto.modo,
        tokenAtacanteUuid: contexto.tokenAtacante?.document.uuid,
        actorPortadorUuid: actor.uuid,
        tipo: contexto.tipo
      }, "inicio", moduleId);
      break;
    }
    case "resonancia-arcana":
      if (contexto.opcion === "sifon") {
        const pact = actor.system.spells.pact;
        await actor.update({ "system.spells.pact.value": Math.min(pact.max, pact.value + 1) });
      } else {
        await ponerBanderaTemporal(actor, "mutarSiguienteEvocacion", { tipo: contexto.tipo }, "inicio", moduleId);
      }
      break;
    case "paso-esteril":
      await ponerBanderaTemporal(actor, "anularSiguienteDaño", {
        fuenteActorId: contexto.fuenteActorId ?? null
      }, "inicio", moduleId);
      await ponerBanderaTemporal(actor, "intangible", {}, "inicio", moduleId);
      await crearEfecto(actor, "Invisible e intangible por Paso Estéril", ["invisible"], [], "intangible", moduleId);
      break;
    case "geometria-singular":
      await ponerBanderaTemporal(actor, "mejoraSiguienteEvocacion", contexto, "inicio", moduleId);
      break;
  }
}

async function prepararBaluarte(actor, contexto) {
  if (!puedeModificar(contexto.aliado.actor)) {
    ui.notifications.error(`El usuario actual no tiene permiso para modificar a ${contexto.aliado.actor.name}. Activa el artefacto como Director de Juego.`);
    return null;
  }
  const tokenPortador = tokenDeActor(actor);
  if (!tokenPortador) {
    ui.notifications.warn("El portador necesita un token en la escena para teletransportarse.");
    return null;
  }

  const destino = buscarEspacioAdyacente(tokenPortador, contexto.aliado);
  if (!destino) {
    ui.notifications.warn("No hay un espacio desocupado adyacente al aliado dentro de 30 pies.");
    return null;
  }

  if (contexto.modo === "castigo") {
    const tokenAtacante = contexto.tokenAtacante;
    const center = {
      x: destino.x + tokenPortador.document.width * canvas.grid.size / 2,
      y: destino.y + tokenPortador.document.height * canvas.grid.size / 2
    };
    if (canvas.grid.measurePath([center, tokenAtacante.center]).distance > 15) {
      ui.notifications.warn("El atacante elegido debe estar a 15 pies o menos del destino del portador.");
      return null;
    }
  }

  return { token: tokenPortador, ...destino };
}

async function tirarSalvacion(actor) {
  const rolls = await actor.rollSavingThrow(
    { ability: "con", target: 12 },
    { configure: false },
    { data: { flavor: "Salvación de Constitución CD 12 del artefacto" } }
  );
  const roll = rolls?.[0];
  if (!roll) return null;
  return roll.isSuccess ?? (Number(roll.total) >= 12);
}

async function aplicarDañoDeDadoDeGolpe(actor) {
  const clase = actor.system.attributes?.hd?.classes?.find(item => item.system?.hd?.denomination);
  const denominacion = actor.system.isNPC
    ? `d${actor.system.attributes?.hd?.denomination}`
    : clase?.system.hd.denomination;
  if (!/^d\d+$/.test(denominacion ?? "")) {
    throw new Error("No se pudo determinar el dado de golpe de la clase del portador.");
  }

  const roll = await new Roll(`1${denominacion}`).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: "Daño psíquico por fallar la salvación del artefacto"
  });
  await actor.applyDamage([{ type: "psychic", value: roll.total }]);
}

async function aplicarGeometria(activity, mejora, messageConfig, moduleId) {
  const template = activity.target?.template;
  const area = Number(template?.size);
  const alcance = Number(activity.range?.value);

  if (mejora.opcion === "focal" && Number.isFinite(area) && area > 0) {
    activity.updateSource({ "target.template.size": area / 2 });
  } else if (mejora.opcion === "vector-rango" && Number.isFinite(alcance) && alcance > 0) {
    activity.updateSource({ "range.value": alcance * 2 });
  } else if (mejora.opcion === "vector-area" && Number.isFinite(area) && area > 0) {
    activity.updateSource({ "target.template.size": area * 2 });
  } else if (mejora.opcion === "vector-cobertura") {
    agregarMarcaMensaje(messageConfig, moduleId, { ignorarCoberturas: true });
  } else {
    ui.notifications.warn("No se pudo modificar el área o el alcance de este conjuro.");
  }
}

async function completarMejoraDeConjuro(actor, item, moduleId) {
  if (!esEvocacion(item)) return;
  const mejora = actor.getFlag(moduleId, "mejoraSiguienteEvocacion");
  if (!mejora) return;

  if (mejora.opcion === "focal" || mejora.opcion === "vector-cobertura") {
    for (const token of game.user.targets ?? []) {
      if (!token.actor) continue;
      if (!puedeModificar(token.actor)) {
        ui.notifications.warn(`No se puede automatizar el efecto de Geometría Singular sobre ${token.actor.name} sin permiso de Director de Juego.`);
        continue;
      }
      const key = mejora.opcion === "focal"
        ? "desventajaSiguienteSalvacion"
        : "ignorarCoberturaSiguienteTirada";
      await ponerBanderaTemporal(token.actor, key, {}, "fin", moduleId);
    }
  }
  await actor.unsetFlag(moduleId, "mejoraSiguienteEvocacion");
}

async function ejecutarContraataque(actorAliado, datos, moduleId) {
  const tokenObjetivo = await fromUuid(datos.tokenAtacanteUuid);
  const actorPortador = await fromUuid(datos.actorPortadorUuid);
  const tokenPortador = tokenDeActor(actorPortador);
  const actorObjetivo = tokenObjetivo?.actor;
  if (!tokenObjetivo || !tokenPortador || !actorObjetivo) {
    ui.notifications.warn("No se encontró al atacante para Castigo del Vacío.");
    return;
  }
  if (distancia(tokenPortador, tokenObjetivo) > 15) {
    ui.notifications.warn("El atacante ya no está a 15 pies o menos del escudo.");
    return;
  }
  exigirPermiso(actorObjetivo);
  const cantidad = Math.floor(datos.totalOriginal / 2);
  if (cantidad <= 0) return;

  await actorObjetivo.applyDamage([{ type: datos.tipo, value: cantidad }]);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: actorAliado }),
    content: `<p><strong>Castigo del Vacío:</strong> ${actorObjetivo.name} recibe ${cantidad} de daño ${datos.tipo === "force" ? "de Fuerza" : "Psíquico"}.</p>`,
    flags: { [moduleId]: { objectId: "baluarte-del-martir" } }
  });
}

async function elegirAliado(actor, rango, mensaje) {
  const tokenPortador = tokenDeActor(actor);
  const opciones = [...(game.user.targets ?? [])].filter(token => {
    return token.actor && token.actor.id !== actor.id && distancia(tokenPortador, token) <= rango;
  });
  const id = await elegirToken(mensaje, opciones);
  return opciones.find(token => token.id === id) ?? null;
}

async function elegirAtacante(aliado, actor) {
  const opciones = [...(game.user.targets ?? [])].filter(token => {
    return token.id !== aliado.id && token.actor && token.actor.id !== actor.id;
  });
  const id = await elegirToken("Elige al atacante situado a 15 pies o menos del portador.", opciones);
  return opciones.find(token => token.id === id) ?? null;
}

async function elegirToken(mensaje, tokens) {
  if (!tokens.length) {
    ui.notifications.warn("Selecciona con el objetivo un token válido antes de activar el artefacto.");
    return null;
  }
  return elegir(mensaje, tokens.map(token => [token.id, token.name]));
}

function buscarEspacioAdyacente(portador, aliado) {
  const grid = canvas.grid;
  const size = grid.size;
  const target = aliado.document;
  const columns = Math.max(1, Math.ceil(target.width));
  const rows = Math.max(1, Math.ceil(target.height));
  const candidates = [];

  for (let x = 0; x < columns; x++) {
    candidates.push({ x: target.x + x * size, y: target.y - size });
    candidates.push({ x: target.x + x * size, y: target.y + rows * size });
  }
  for (let y = 0; y < rows; y++) {
    candidates.push({ x: target.x - size, y: target.y + y * size });
    candidates.push({ x: target.x + columns * size, y: target.y + y * size });
  }

  return candidates
    .filter(position => !espacioOcupado(portador, position))
    .map(position => ({ ...position, distance: distanciaAposicion(portador, position) }))
    .filter(position => position.distance <= 30)
    .sort((a, b) => a.distance - b.distance)[0] ?? null;
}

function espacioOcupado(portador, position) {
  const size = canvas.grid.size;
  const width = portador.document.width * size;
  const height = portador.document.height * size;
  return canvas.tokens.placeables.some(token => {
    if (token.id === portador.id) return false;
    const otherWidth = token.document.width * size;
    const otherHeight = token.document.height * size;
    return position.x < token.document.x + otherWidth && position.x + width > token.document.x
      && position.y < token.document.y + otherHeight && position.y + height > token.document.y;
  });
}

function distanciaAposicion(token, position) {
  const size = canvas.grid.size;
  const center = {
    x: position.x + token.document.width * size / 2,
    y: position.y + token.document.height * size / 2
  };
  return canvas.grid.measurePath([token.center, center]).distance;
}

function distancia(origen, destino) {
  if (!origen || !destino || !canvas?.grid) return Infinity;
  return canvas.grid.measurePath([origen.center, destino.center]).distance;
}

function tokenDeActor(actor) {
  return canvas.tokens.placeables.find(token => token.actor?.id === actor?.id)
    ?? actor?.getActiveTokens?.()[0]
    ?? null;
}

function esDagaPsiquica(item) {
  return normalizar(item?.name ?? "").includes("daga psiquica");
}

function esEvocacion(item) {
  const school = normalizar(item?.system?.school ?? "");
  return item?.type === "spell" && ["evo", "evocacion", "evocation"].includes(school);
}

function normalizar(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function cambiosVelocidadCero(actor) {
  return Object.entries(actor.system.attributes?.movement ?? {})
    .filter(([, value]) => Number.isFinite(value))
    .map(([key]) => ({
      key: `system.attributes.movement.${key}`,
      mode: CONST.ACTIVE_EFFECT_MODES.OVERRIDE,
      value: 0
    }));
}

async function crearEfecto(actor, name, statuses, changes, key, moduleId) {
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name,
    img: "icons/svg/aura.svg",
    statuses,
    changes,
    flags: { [moduleId]: { estadoTemporal: { key } } }
  }]);
}

async function ponerBanderaTemporal(actor, key, valores, momento, moduleId) {
  const combat = game.combat;
  await actor.setFlag(moduleId, key, {
    ...valores,
    momento,
    combate: combat?.id ?? null,
    turno: combat ? `${combat.round}:${combat.turn}` : null,
    haEmpezadoSiguienteTurno: false
  });
}

function quitarBandera(actor, key, moduleId) {
  actor.unsetFlag(moduleId, key).catch(error => {
    console.error(`${moduleId} | No se pudo retirar el efecto temporal ${key}`, error);
  });
}

async function actualizarDuracionesDeTurno(combat, moduleId) {
  const actorActual = combat.combatant?.actor;
  if (!actorActual) return;
  const turnoActual = `${combat.round}:${combat.turn}`;

  for (const actor of actoresEnEscena()) {
    if (!puedeModificar(actor)) continue;
    for (const key of CLAVES_TEMPORALES) {
      const estado = actor.getFlag(moduleId, key);
      if (!estado || estado.combate !== combat.id || estado.turno === turnoActual) continue;

      if (estado.momento === "inicio" && actor.id === actorActual.id) {
        await limpiarTemporal(actor, key, moduleId);
      } else if (estado.momento === "fin") {
        if (actor.id === actorActual.id && !estado.haEmpezadoSiguienteTurno) {
          await actor.setFlag(moduleId, key, { ...estado, turno: turnoActual, haEmpezadoSiguienteTurno: true });
        } else if (estado.haEmpezadoSiguienteTurno) {
          await limpiarTemporal(actor, key, moduleId);
        }
      }
    }
  }
}

async function limpiarTemporal(actor, key, moduleId) {
  await actor.unsetFlag(moduleId, key);
  const effects = actor.effects.filter(effect => effect.getFlag(moduleId, "estadoTemporal")?.key === key);
  if (effects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
}

async function limpiarBanderasQuiebreAntiguas(moduleId, legacyModuleId) {
  const keys = ["proximoAtaqueAutomatico", "ataquesAutomaticosContraPortador"];
  for (const actor of actoresEnEscena()) {
    if (!puedeModificar(actor)) continue;
    for (const namespace of [moduleId, legacyModuleId]) {
      for (const key of keys) await actor.unsetFlag(namespace, key);
    }
  }
}

function actoresEnEscena() {
  return [...new Set([
    ...game.actors.contents,
    ...(canvas?.tokens?.placeables ?? []).map(token => token.actor).filter(Boolean)
  ])];
}

function puedeModificar(actor) {
  return game.user.isGM || actor.isOwner;
}

function fuenteCoincide(efecto, options) {
  if (!efecto.fuenteActorId) return true;
  const origen = options.originatingMessage ?? options.origin;
  const actorOrigen = origen?.speaker?.actor
    ?? origen?.system?.speaker?.actor
    ?? origen?.actor?.id
    ?? origen?.actor?.uuid;
  return actorOrigen === efecto.fuenteActorId;
}

function exigirPermiso(actor) {
  if (!puedeModificar(actor)) {
    throw new Error(`El usuario actual no tiene permiso para modificar a ${actor.name}. Activa el artefacto como Director de Juego.`);
  }
}

async function devolverUso(activity, results) {
  if (results?.updates) await activity.refund(results.updates);
}

async function crearMensajeActivacion(actor, objectId, superada, moduleId) {
  const nombres = {
    "quiebre-de-la-ley": "Quiebre de la Ley",
    "baluarte-del-martir": "Baluarte del mártir",
    "resonancia-arcana": "Resonancia Arcana",
    "paso-esteril": "Paso Estéril",
    "geometria-singular": "Geometría Singular"
  };
  const estado = superada
    ? "Superaste la salvación de Constitución CD 12."
    : "Fallaste la salvación de Constitución CD 12 y recibiste el daño psíquico de un dado de golpe de tu clase.";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p><strong>${nombres[objectId]}:</strong> ${estado}</p>`,
    flags: { [moduleId]: { objectId } }
  });
}

function agregarMarcaMensaje(messageConfig, moduleId, marca) {
  if (!messageConfig?.data) return;
  messageConfig.data.flags ??= {};
  messageConfig.data.flags[moduleId] = {
    ...messageConfig.data.flags[moduleId],
    ...marca
  };
}

function elegir(titulo, opciones) {
  const botones = opciones.map(([action, label], index) => ({
    action,
    label,
    default: index === 0,
    callback: () => action
  }));
  return foundry.applications.api.DialogV2.wait({
    window: { title: titulo },
    content: "<p>Elige una opción para resolver la reacción.</p>",
    buttons: botones,
    rejectClose: false
  });
}
