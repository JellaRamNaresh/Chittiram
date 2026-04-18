const SMILE_ALIASES = [
  "mouthSmile",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthSmile_L",
  "mouthSmile_R",
];
const FROWN_ALIASES = [
  "mouthFrownLeft",
  "mouthFrownRight",
  "mouthFrown_L",
  "mouthFrown_R",
  "mouthSadLeft",
  "mouthSadRight",
];
const BROW_UP_ALIASES = [
  "browInnerUp",
  "browOuterUpLeft",
  "browOuterUpRight",
  "browOuterUp_L",
  "browOuterUp_R",
];
const BROW_DOWN_ALIASES = [
  "browDownLeft",
  "browDownRight",
  "browDown_L",
  "browDown_R",
];
const EYE_SQUINT_ALIASES = [
  "eyeSquintLeft",
  "eyeSquintRight",
  "eyeSquint_L",
  "eyeSquint_R",
];
const EYE_WIDE_ALIASES = [
  "eyeWideLeft",
  "eyeWideRight",
  "eyeWide_L",
  "eyeWide_R",
];
let blinkInterval = null;

function collectMorphMeshes(root) {
  const meshes = [];

  root?.traverse?.((node) => {
    if (node?.isMesh && node.morphTargetDictionary) {
      meshes.push(node);
    }
  });

  return meshes;
}

function setMorphValue(meshes, aliases, value) {
  for (const mesh of meshes) {
    const dictionary = mesh.morphTargetDictionary || {};
    const influences = mesh.morphTargetInfluences || [];

    for (const alias of aliases) {
      const index = dictionary[alias];
      if (index === undefined) {
        continue;
      }
      influences[index] = value;
    }
  }
}

export function applyEmotion(avatar, type, options = {}) {
  const normalized = String(type || "neutral").trim().toLowerCase();
  const meshes = collectMorphMeshes(avatar);
  const fallbackHead = options.fallbackHead || null;

  setMorphValue(meshes, SMILE_ALIASES, 0);
  setMorphValue(meshes, FROWN_ALIASES, 0);
  setMorphValue(meshes, BROW_UP_ALIASES, 0);
  setMorphValue(meshes, BROW_DOWN_ALIASES, 0);
  setMorphValue(meshes, EYE_SQUINT_ALIASES, 0);
  setMorphValue(meshes, EYE_WIDE_ALIASES, 0);

  if (normalized === "happy") {
    setMorphValue(meshes, SMILE_ALIASES, 1);
    setMorphValue(meshes, EYE_SQUINT_ALIASES, 0.28);
  } else if (normalized === "sad") {
    setMorphValue(meshes, FROWN_ALIASES, 0.7);
    setMorphValue(meshes, BROW_UP_ALIASES, 0.45);
  } else if (normalized === "angry") {
    setMorphValue(meshes, FROWN_ALIASES, 0.45);
    setMorphValue(meshes, BROW_DOWN_ALIASES, 0.82);
    setMorphValue(meshes, EYE_SQUINT_ALIASES, 0.35);
  } else if (normalized === "surprised") {
    setMorphValue(meshes, BROW_UP_ALIASES, 0.78);
    setMorphValue(meshes, EYE_WIDE_ALIASES, 0.75);
  } else if (normalized === "confused") {
    setMorphValue(meshes, BROW_DOWN_ALIASES, 0.32);
    setMorphValue(meshes, BROW_UP_ALIASES, 0.18);
  }

  if (fallbackHead?.material?.color) {
    const color =
      normalized === "happy"
        ? "#87f7a9"
        : normalized === "sad"
          ? "#8fb8ff"
          : normalized === "angry"
            ? "#ff9b9b"
            : "#43d6c5";
    fallbackHead.material.color.set(color);
  }
}

export function startBlinking(meshes) {
  if (blinkInterval) {
    clearInterval(blinkInterval);
  }

  const blinkTargets = Array.isArray(meshes) ? meshes : [];

  blinkInterval = window.setInterval(() => {
    let usedMorphBlink = false;

    blinkTargets.forEach((mesh) => {
      if (!mesh) {
        return;
      }

      if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        const left =
          mesh.morphTargetDictionary.eyeBlinkLeft ?? mesh.morphTargetDictionary.eyeBlink_L;
        const right =
          mesh.morphTargetDictionary.eyeBlinkRight ?? mesh.morphTargetDictionary.eyeBlink_R;

        if (left !== undefined && right !== undefined) {
          mesh.morphTargetInfluences[left] = 1;
          mesh.morphTargetInfluences[right] = 1;
          usedMorphBlink = true;

          window.setTimeout(() => {
            mesh.morphTargetInfluences[left] = 0;
            mesh.morphTargetInfluences[right] = 0;
          }, 120);
        }
      }
    });

    if (usedMorphBlink) {
      return;
    }

    blinkTargets.forEach((mesh) => {
      const baseScale = mesh?.userData?.baseBlinkScale;
      if (!baseScale || !mesh?.scale) {
        return;
      }

      mesh.scale.set(baseScale.x, Math.max(baseScale.y * 0.1, 0.01), baseScale.z);
      window.setTimeout(() => {
        mesh.scale.copy(baseScale);
      }, 120);
    });
  }, 3000 + Math.random() * 2000);
}

export function createEmotionController(target) {
  return {
    root: target?.root || null,
    pivot: target?.pivot || null,
    fallbackHead: target?.fallbackHead || null,
  };
}

export function setEmotion(controller, emotion) {
  if (!controller) {
    return;
  }

  applyEmotion(controller.root, emotion, {
    pivot: controller.pivot,
    fallbackHead: controller.fallbackHead,
  });
}
