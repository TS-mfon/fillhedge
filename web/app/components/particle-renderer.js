import {
  BufferAttribute, BufferGeometry, Color, OrthographicCamera, Points, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer,
} from "three";
import { gsap } from "gsap/gsap-core.js";
import { sampleGeometry } from "./particle-geometry.js";

const forms = [
  { path: "/litho/pavilion.webp", longest: 3.5 },
  { path: "/litho/dome.webp", longest: 3.4 },
  { path: "/litho/column.webp", longest: 3.12 },
];

const vertex = /* glsl */ `
  uniform vec3 uWeights;
  uniform vec2 uPointer;
  uniform float uPointerStrength;
  uniform float uAspect;
  uniform float uTime;
  uniform float uPixelRatio;
  attribute vec4 aPavilion;
  attribute vec4 aDome;
  attribute vec4 aColumn;
  attribute float aSeed;
  varying float vTone;
  varying float vSeed;

  void main() {
    vec4 sampled = aPavilion * uWeights.x + aDome * uWeights.y + aColumn * uWeights.z;
    vTone = sampled.w;
    vSeed = aSeed;
    vec3 point = sampled.xyz;
    float swing = 1.0 - max(uWeights.x, max(uWeights.y, uWeights.z));
    float phase = aSeed * 6.283185;
    point.xy += vec2(cos(phase), sin(phase)) * swing * (0.06 + aSeed * 0.66);
    point.x += sin(uTime * 0.55 + phase + point.y * 2.5) * 0.014;
    point.y += cos(uTime * 0.43 + phase + point.x * 2.1) * 0.012;

    vec4 clip = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
    vec2 delta = (clip.xy / clip.w - uPointer) * vec2(uAspect, 1.0);
    float falloff = 1.0 - smoothstep(0.015, 0.43, length(delta));
    vec2 bend = normalize(delta + vec2(0.00001)) * falloff * falloff * uPointerStrength;
    clip.xy += bend * vec2(0.32 / uAspect, 0.32) * clip.w;
    gl_Position = clip;
    gl_PointSize = (1.03 + step(0.83, aSeed) * 0.63 + vTone * 0.38) * uPixelRatio;
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uClay;
  uniform vec3 uSand;
  varying float vTone;
  varying float vSeed;

  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    float edge = 1.0 - smoothstep(0.18, 0.49, radius);
    float brightness = smoothstep(0.24, 0.8, vTone + (vSeed - 0.5) * 0.42);
    gl_FragColor = vec4(mix(uClay, uSand, brightness), edge * (0.23 + vTone * 0.51));
    #include <colorspace_fragment>
  }
`;

function sampleImage({ path, longest }, count) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error(`Could not load ${path}`));
    image.onload = () => {
      try {
        const scale = Math.min(1, 300 / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.round(image.naturalWidth * scale);
        const height = Math.round(image.naturalHeight * scale);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Image sampling is unavailable.");
        context.drawImage(image, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        const silhouette = [];
        for (let pixel = 0; pixel < width * height; pixel++) {
          if (pixels[pixel * 4 + 3] <= 100) continue;
          silhouette.push(pixel);
          const x = pixel % width;
          const border = x === 0 || x === width - 1 || pixel < width || pixel >= width * (height - 1);
          const edge = border || pixels[(pixel - 1) * 4 + 3] <= 100 || pixels[(pixel + 1) * 4 + 3] <= 100
            || pixels[(pixel - width) * 4 + 3] <= 100 || pixels[(pixel + width) * 4 + 3] <= 100;
          const rim = !border && Math.abs(pixels[(pixel - 1) * 4] - pixels[(pixel + 1) * 4]) > 19;
          if (edge || rim) silhouette.push(pixel, pixel);
        }
        if (!silhouette.length) throw new Error(`Empty silhouette ${path}`);

        const positions = new Float32Array(count * 4);
        const dimension = longest / Math.max(width, height);
        for (let index = 0; index < count; index++) {
          const point = silhouette[Math.floor(Math.random() * silhouette.length)];
          const source = point * 4;
          const target = index * 4;
          const brightness = (pixels[source] * 0.31 + pixels[source + 1] * 0.55 + pixels[source + 2] * 0.14) / 255;
          positions[target] = (point % width + Math.random() - width / 2) * dimension;
          positions[target + 1] = (height / 2 - Math.floor(point / width) - Math.random()) * dimension;
          positions[target + 2] = (brightness - 0.66) * 0.55 + (Math.random() - 0.5) * 0.17;
          positions[target + 3] = Math.max(0.08, Math.min(1, (brightness - 0.34) * 1.6));
        }
        resolve(positions);
      } catch (error) {
        reject(error);
      }
    };
    image.src = path;
  });
}

export async function createParticleField(host, initialStage, initialPaused, interactive, signal) {
  const mobile = window.matchMedia("(max-width: 720px)").matches;
  const count = mobile ? 25_000 : 60_000;
  const sample = (index) => sampleImage(forms[index], count).catch(() => sampleGeometry(index, count));
  const positions = interactive ? await Promise.all(forms.map((_, index) => sample(index))) : [await sample(initialStage)];
  if (signal.aborted || !host.isConnected) return null;

  const renderer = new WebGLRenderer({ alpha: true, antialias: false, powerPreference: "low-power" });
  const scene = new Scene();
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 10);
  camera.position.z = 4;

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
  const firstForm = new BufferAttribute(positions[0], 4);
  geometry.setAttribute("aPavilion", firstForm);
  geometry.setAttribute("aDome", positions[1] ? new BufferAttribute(positions[1], 4) : firstForm);
  geometry.setAttribute("aColumn", positions[2] ? new BufferAttribute(positions[2], 4) : firstForm);
  geometry.setAttribute("aSeed", new BufferAttribute(Float32Array.from({ length: count }, () => Math.random()), 1));

  const target = new Vector2(8, 8);
  const pointer = new Vector2(8, 8);
  const weights = new Vector3(Number(initialStage === 0), Number(initialStage === 1), Number(initialStage === 2));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      uWeights: { value: weights },
      uPointer: { value: pointer },
      uPointerStrength: { value: 0 },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uClay: { value: new Color("#c47a52") },
      uSand: { value: new Color("#d9b892") },
    },
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  const marker = document.createElement("i");
  marker.className = "fh-particle-pointer";

  let frame = 0;
  let progress = 0;
  let lastTime = 0;
  let stage = initialStage;
  let painting = true;
  let paused = initialPaused || !interactive;
  let interacting = false;
  let contextLost = false;
  let visible = true;

  function queueFrame() {
    if (!frame && painting && !paused && visible && !document.hidden && !contextLost) frame = requestAnimationFrame(draw);
  }

  function draw(time) {
    frame = 0;
    if (!painting || !visible || document.hidden || contextLost) {
      lastTime = 0;
      return;
    }

    const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0;
    lastTime = time;
    progress += dt;
    pointer.lerp(target, Math.min(1, dt * 14));
    const strength = material.uniforms.uPointerStrength;
    strength.value += ((interacting ? 1 : 0) - strength.value) * Math.min(1, dt * 10);
    material.uniforms.uTime.value = progress;
    points.rotation.y = Math.sin(progress * 0.31) * 0.09;
    renderer.render(scene, camera);
    queueFrame();
  }

  function resize() {
    if (!painting || contextLost) return;
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    const ratio = width / height;
    const halfHeight = Math.max(1.77, 1.93 / ratio);
    camera.left = -halfHeight * ratio;
    camera.right = halfHeight * ratio;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.setSize(width, height, false);
    material.uniforms.uAspect.value = ratio;
    material.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    renderer.render(scene, camera);
  }

  function movePointer(event) {
    if (paused || !visible || event.pointerType === "touch") return;
    const box = host.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    if (!box.width || !box.height || x < 0 || x > 1 || y < 0 || y > 1) {
      restPointer();
      return;
    }

    target.set(x * 2 - 1, 1 - y * 2);
    if (!interacting) pointer.copy(target);
    interacting = true;
    marker.style.transform = `translate3d(${event.clientX - box.left - 4}px, ${event.clientY - box.top - 4}px, 0)`;
    marker.dataset.active = "true";
  }

  function restPointer() {
    interacting = false;
    delete marker.dataset.active;
  }

  function lostContext() {
    contextLost = true;
    restPointer();
    delete host.dataset.particlesReady;
  }

  function restoreContext() {
    contextLost = false;
    resize();
    host.dataset.particlesReady = "true";
    queueFrame();
  }

  const stageWeights = (next) => ({ x: Number(next === 0), y: Number(next === 1), z: Number(next === 2) });
  const resizeObserver = new ResizeObserver(resize);
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) queueFrame();
    else restPointer();
  });

  renderer.domElement.className = "fh-particle-canvas";
  host.append(renderer.domElement);
  if (interactive) host.append(marker);
  resize();
  host.dataset.particlesReady = "true";
  resizeObserver.observe(host);
  if (interactive) {
    intersection.observe(host);
    window.addEventListener("pointermove", movePointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", restPointer);
    document.addEventListener("visibilitychange", queueFrame);
  }
  renderer.domElement.addEventListener("webglcontextlost", lostContext);
  renderer.domElement.addEventListener("webglcontextrestored", restoreContext);
  queueFrame();

  return {
    setStage(next) {
      if (stage === next) return;
      stage = next;
      if (paused || !visible) {
        gsap.set(weights, stageWeights(stage));
        if (!contextLost) renderer.render(scene, camera);
      } else {
        gsap.to(weights, { ...stageWeights(stage), duration: 1.32, ease: "power3.inOut", overwrite: true });
      }
    },
    setPaused(next) {
      if (paused === next) return;
      paused = next;
      if (paused) {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
        restPointer();
        material.uniforms.uPointerStrength.value = 0;
        gsap.killTweensOf(weights);
        gsap.set(weights, stageWeights(stage));
        if (!contextLost) renderer.render(scene, camera);
      } else {
        queueFrame();
      }
    },
    dispose() {
      painting = false;
      cancelAnimationFrame(frame);
      gsap.killTweensOf(weights);
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener("pointermove", movePointer);
      document.documentElement.removeEventListener("pointerleave", restPointer);
      document.removeEventListener("visibilitychange", queueFrame);
      renderer.domElement.removeEventListener("webglcontextlost", lostContext);
      renderer.domElement.removeEventListener("webglcontextrestored", restoreContext);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      marker.remove();
      delete host.dataset.particlesReady;
    },
  };
}
