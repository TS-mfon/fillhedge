const tau = 2 * Math.PI;
const randomBetween = (min, max) => min + Math.random() * (max - min);

function pavilion() {
  const part = Math.random();
  if (part < 0.37) return [randomBetween(-1.52, 1.52), randomBetween(0.48, 0.58), randomBetween(-0.76, 0.76)];
  if (part < 0.63) return [randomBetween(-1.42, 1.42), randomBetween(-0.68, -0.56), randomBetween(-0.72, 0.72)];
  const bay = Math.floor(Math.random() * 4);
  const x = -1.12 + bay * 0.75 + randomBetween(-0.035, 0.035);
  const z = (Math.random() > 0.5 ? 0.52 : -0.52) + randomBetween(-0.035, 0.035);
  return [x, randomBetween(-0.56, 0.48), z];
}

function dome() {
  const rib = Math.floor(Math.random() * 18) * tau / 18;
  const ring = Math.random() < 0.21;
  const angle = ring ? Math.random() * tau : rib + randomBetween(-0.02, 0.02);
  const latitude = ring ? randomBetween(-0.05, 0.02) : randomBetween(0, 1.32);
  const radius = Math.cos(latitude) * randomBetween(1.29, 1.36);
  return [Math.cos(angle) * radius, Math.sin(latitude) * 1.67 - 0.74, Math.sin(angle) * radius * 0.76];
}

function column() {
  const part = Math.random();
  const angle = Math.random() * tau;
  if (part < 0.57) {
    const radius = 0.19 + Math.cos(angle * 18) * 0.013;
    return [Math.cos(angle) * radius, randomBetween(-1.23, 1.17), Math.sin(angle) * radius];
  }
  if (part < 0.74) {
    const step = Math.floor(Math.random() * 3);
    const radius = 0.34 - step * 0.034;
    return [Math.cos(angle) * radius, -1.54 + step * 0.09 + randomBetween(0, 0.06), Math.sin(angle) * radius];
  }
  if (part < 0.86) return [randomBetween(-0.36, 0.36), randomBetween(1.39, 1.53), randomBetween(-0.20, 0.20)];
  const curl = randomBetween(0, tau * 2);
  const side = Math.random() > 0.5 ? 1 : -1;
  const radius = 0.13 * (1 - curl / (tau * 2)) + randomBetween(0, 0.016);
  return [side * (0.23 + Math.cos(curl) * radius), 1.27 + Math.sin(curl) * radius, randomBetween(-0.09, 0.12)];
}

const forms = [pavilion, dome, column];

export function sampleGeometry(stage, count) {
  const points = new Float32Array(count * 4);
  const rotation = stage === 0 ? 0.49 : 0.13;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  for (let index = 0; index < count; index++) {
    const [x, y, z] = forms[stage]();
    const depth = x * sine + z * cosine;
    points.set([x * cosine - z * sine, y + depth * 0.13, depth, randomBetween(0.36, 0.88)], index * 4);
  }
  return points;
}
