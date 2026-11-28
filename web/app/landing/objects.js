import {
  ACESFilmicToneMapping,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  WebGLRenderer,
} from "three";

const RECORD_RADIUS = 64;
const CASE_WIDTH = 154;
const CASE_HEIGHT = 140;

function loadArt(url, requests) {
  if (!url) return Promise.resolve(null);
  const pending = requests.get(url);
  if (pending) return pending;
  const request = new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
  requests.set(url, request);
  return request;
}

function imageCover(context, image, size) {
  if (!image || !image.naturalWidth || !image.naturalHeight) return;
  const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  context.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
}

function printBackground(context, size, ink, index, image) {
  context.fillStyle = ink;
  context.fillRect(0, 0, size, size);
  if (image) imageCover(context, image, size);
  else {
    context.save();
    context.translate(size / 2, size / 2);
    context.rotate(0.33 + index * 0.39);
    for (let line = -size; line <= size; line += 16) {
      context.fillStyle = line % 32 ? "#f1f1ee9c" : "#0d0d0d48";
      context.fillRect(line, -size, 2 + index, size * 2);
    }
    context.restore();
  }
  const sheen = context.createLinearGradient(0, size, size, 0);
  sheen.addColorStop(0, "#12191948");
  sheen.addColorStop(0.46, "#e7faed35");
  sheen.addColorStop(0.66, "#ffffff0f");
  sheen.addColorStop(1, "#141b252b");
  context.fillStyle = sheen;
  context.fillRect(0, 0, size, size);
}

function printDisc(context, size, spec, index, image) {
  printBackground(context, size, spec.color, index, image);
  context.lineWidth = 2;
  for (const [offset, color] of [[12, "#161a1acc"], [18, "#f1f1eebc"], [31, "#0d0d0d59"], [42, "#f1f1ee8f"]]) {
    context.beginPath();
    context.strokeStyle = color;
    context.arc(size / 2, size / 2, size / 2 - offset, 0, Math.PI * 2);
    context.stroke();
  }
  context.beginPath();
  context.strokeStyle = "#141919c9";
  context.lineWidth = 11;
  context.arc(size / 2, size / 2, size * 0.084, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = "#0d0d0d";
  context.fillRect(size * 0.18, size * 0.665, size * 0.64, size * 0.14);
  context.fillStyle = "#f1f1ee";
  context.textAlign = "center";
  context.font = `700 ${Math.round(size * 0.064)}px Bricolage Grotesque, sans-serif`;
  context.fillText(spec.name, size / 2, size * 0.752);
  context.fillStyle = "#0d0d0d";
  context.fillRect(size * 0.37, size * 0.2, size * 0.26, size * 0.064);
  context.fillStyle = "#00ff1f";
  context.font = `${Math.round(size * 0.04)}px monospace`;
  context.fillText(`FH / 0${index + 1}`, size / 2, size * 0.246);
}

function printBook(context, size, image, inside) {
  printBackground(context, size, inside ? "#a4c4ae" : "#757880", inside ? 4 : 2, image);
  context.fillStyle = inside ? "#f1f1ee" : "#0d0d0d";
  context.fillRect(0, size * 0.78, size, size * 0.22);
  context.fillStyle = inside ? "#0d0d0d" : "#00ff1f";
  context.font = `700 ${Math.round(size * 0.081)}px Bricolage Grotesque, sans-serif`;
  context.fillText(inside ? "Sale / Relay / Buyback" : "FillHedge", size * 0.07, size * 0.92);
}

function handPrinted(size, draw, photo, requests, signal, invalidate) {
  const sheet = document.createElement("canvas");
  sheet.width = size;
  sheet.height = size;
  const context = sheet.getContext("2d");
  if (!context) throw new Error("Print surface unavailable");
  draw(context, size, null);
  const texture = new CanvasTexture(sheet);
  texture.colorSpace = SRGBColorSpace;
  void loadArt(photo, requests).then((image) => {
    if (!image || signal.aborted) return;
    draw(context, size, image);
    texture.needsUpdate = true;
    invalidate();
  });
  return texture;
}

function face(options) {
  return new MeshStandardMaterial({ ...options, transparent: true });
}

function createDisc(spec, index, requests, signal, invalidate) {
  const disc = new Group();
  const ring = new RingGeometry(13.6, RECORD_RADIUS, 96);
  const texture = handPrinted(512, (canvas, size, image) => printDisc(canvas, size, spec, index, image), spec.image, requests, signal, invalidate);
  const print = face({ map: texture, roughness: 0.52, metalness: 0.08 });
  const gloss = face({ color: spec.color, roughness: 0.23, metalness: 0.51 });
  const polished = face({ color: index === 4 ? 0x00ff1f : 0xaab9bb, roughness: 0.26, metalness: 0.56, side: DoubleSide });
  const hubMaterial = transparentPlastic(0xd3e8dc, 0.53, 0.23);
  const front = new Mesh(ring, print);
  front.position.z = 0.75;
  const back = new Mesh(ring, gloss);
  back.position.z = -0.75;
  back.rotation.y = Math.PI;
  disc.add(front, back, new Mesh(new RingGeometry(8.4, 13.6, 48), hubMaterial));
  if (index === 4) {
    const edge = new Mesh(new RingGeometry(62.2, RECORD_RADIUS, 96), polished);
    edge.position.z = 0.87;
    disc.add(edge);
  }
  for (const radius of [8.4, RECORD_RADIUS]) {
    const rim = new Mesh(new CylinderGeometry(radius, radius, 1.5, 96, 1, true), polished);
    rim.rotation.x = Math.PI / 2;
    disc.add(rim);
  }
  return { group: disc, materials: [[print, 1], [gloss, 1], [polished, 1], [hubMaterial, 0.53]] };
}

function box(owner, width, height, depth, material, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(new BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  owner.add(mesh);
  return mesh;
}

function transparentPlastic(color, opacity, roughness) {
  return new MeshPhysicalMaterial({
    color, clearcoat: 0.8, clearcoatRoughness: 0.12, transparent: true, opacity, depthWrite: false,
    metalness: 0.22, roughness, side: DoubleSide,
  });
}

function createJewelCase(artwork, requests, signal, invalidate) {
  const group = new Group();
  const lid = new Group();
  lid.position.set(-CASE_WIDTH / 2 + 2, 0, 6);
  group.add(lid);

  const shelf = transparentPlastic(0x98b9be, 0.25, 0.34);
  const acrylic = transparentPlastic(0xe8f4ef, 0.16, 0.19);
  const lips = transparentPlastic(0xcaddd7, 0.56, 0.23);
  const spine = transparentPlastic(0x8e9ca1, 0.77, 0.38);
  const height = CASE_HEIGHT;
  const width = CASE_WIDTH;
  box(group, width, height, 2.2, shelf, 0, 0, -4.8);
  box(group, width - 14, height - 14, 2, acrylic, 5, 0, -2.5);
  for (const direction of [-1, 1]) {
    box(group, width, 1.6, 8.8, lips, 0, direction * (height / 2 - 0.8), -1.5);
    box(group, 1.5, height - 4, 8.8, lips, direction * (width / 2 - 0.75), 0, -1.5);
    box(lid, width - 2, 1.1, 4, lips, width / 2 - 2, direction * (height / 2 - 0.55));
    box(lid, 1.1, height - 3, 4, lips, width / 2 - 2 + direction * (width / 2 - 2), 0);
    box(group, 6, 12, 8, spine, 6 - width / 2, direction * (height / 2 - 11), -0.8);
  }
  box(group, 7, height - 4, 9.4, spine, 5.5 - width / 2, 0, -0.5);
  box(lid, width - 3, height - 3, 1.1, acrylic, width / 2 - 2, 0, 1);
  const center = new Mesh(new RingGeometry(6, 10.4, 48), spine);
  center.position.z = -1;
  group.add(center);

  const graphics = artwork.map((photo, index) => {
    const texture = handPrinted(512, (canvas, size, image) => printBook(canvas, size, image, index === 1), photo, requests, signal, invalidate);
    return face({ map: texture, color: 0xffffff, roughness: 0.76, depthWrite: false, side: DoubleSide });
  });
  const cover = new Mesh(new PlaneGeometry(width - 18, height - 13), graphics[0]);
  cover.position.set(width / 2 - 2, 0, 0.45);
  lid.add(cover);
  const inner = new Mesh(new PlaneGeometry(width - 18, height - 13), graphics[1]);
  inner.position.set(4, 0, -1.3);
  group.add(inner);
  return { group, lid, materials: [[shelf, 0.25], [acrylic, 0.16], [lips, 0.56], [spine, 0.77]], graphics };
}

function applyPose(object, state, viewport) {
  object.group.visible = state.alpha > 0.001;
  if (!object.group.visible) return;
  object.group.position.set(state.x - viewport.width / 2, viewport.height / 2 - state.y, state.z);
  object.group.rotation.set(state.rx, state.ry, state.rz);
  object.group.scale.setScalar(state.scale);
  for (const [material, opacity] of object.materials) material.opacity = state.alpha * opacity;
}

function disposeObjects(scene) {
  const disposed = new Set();
  scene.traverse((object) => {
    if (!object.isMesh) return;
    if (!disposed.has(object.geometry)) {
      disposed.add(object.geometry);
      object.geometry.dispose();
    }
    if (disposed.has(object.material)) return;
    disposed.add(object.material);
    object.material.map?.dispose();
    object.material.dispose();
  });
}

export function createScene(canvas, details, artwork, signal, invalidate) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.45));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 1900);
  camera.position.z = 1040;
  scene.add(new HemisphereLight(0xe9f3ff, 0x4a523e, 2.05));
  const key = new DirectionalLight(0xffffff, 2.6);
  key.position.set(-3, 7, 10);
  scene.add(key);
  const rim = new DirectionalLight(0xb6caff, 1.15);
  rim.position.set(8, -5, 3);
  scene.add(rim);

  try {
    const requests = new Map();
    const discs = details.map((spec, index) => createDisc(spec, index, requests, signal, invalidate));
    const jewelCase = createJewelCase(artwork, requests, signal, invalidate);
    scene.add(jewelCase.group, ...discs.map((disc) => disc.group));

    return {
      resize(viewport) {
        camera.left = -viewport.width / 2;
        camera.right = viewport.width / 2;
        camera.top = viewport.height / 2;
        camera.bottom = -viewport.height / 2;
        camera.updateProjectionMatrix();
        renderer.setSize(viewport.width, viewport.height, false);
      },
      draw(state, viewport) {
        applyPose(jewelCase, state.case, viewport);
        jewelCase.lid.rotation.y = -Math.PI * 0.81 * state.lid;
        for (const graphic of jewelCase.graphics) graphic.opacity = state.case.alpha * state.booklet * 0.91;
        discs.forEach((disc, index) => applyPose(disc, state.discs[index], viewport));
        renderer.render(scene, camera);
      },
      dispose() {
        disposeObjects(scene);
        renderer.dispose();
      },
    };
  } catch (error) {
    disposeObjects(scene);
    renderer.dispose();
    throw error;
  }
}
