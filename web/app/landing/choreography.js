const STACK_ENDS = [0.51, 0.565, 0.625, 0.685, 0.745];
const LETTER_ENTRIES = [0.01, 0.17, 0.33, 0.49, 0.65];
const SPREAD = [
  [0.14, -40, 1.10, 0.26, -0.35, -0.60],
  [0.30, 52, 1.20, -0.46, 0.20, 0.32],
  [0.51, -52, 1.05, 0.30, 0.36, -0.3],
  [0.69, 41, 1.23, -0.22, -0.14, 0.66],
  [0.86, -33, 1.04, 0.10, 0.40, -0.38],
];
const POSE_FIELDS = ["x", "y", "scale", "rx", "ry", "rz", "z", "alpha"];

function pose(x, y, scale, rx = 0, ry = 0, rz = 0, z = 0, alpha = 1) {
  return { x, y, scale, rx, ry, rz, z, alpha };
}

function clamp(value) {
  return Math.max(0, Math.min(value, 1));
}

function interval(value, start, end) {
  return clamp((value - start) / Math.max(0.00001, end - start));
}

function smooth(value) {
  return value * value * (3 - 2 * value);
}

function eased(value, start, end) {
  return smooth(interval(value, start, end));
}

function blend(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return a + (b - a) * t;
}

function blendPose(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return Object.fromEntries(POSE_FIELDS.map((field) => [field, blend(a[field], b[field], t)]));
}

function blendScenes(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    case: blendPose(a.case, b.case, t),
    discs: a.discs.map((disc, index) => blendPose(disc, b.discs[index], t)),
    lid: blend(a.lid, b.lid, t),
    booklet: blend(a.booklet, b.booklet, t),
  };
}

function inCase(housing, index) {
  return { ...housing, z: housing.z + (index + 1) * 1.1 * housing.scale, alpha: 1 };
}

function heroScene(scroll, layout, seed) {
  const { hero, width, height, dock, prints } = layout;
  const progress = interval(scroll, hero.top, hero.top + hero.height - height);
  const scale = Math.min(2.05, width / 553);
  const rise = eased(progress, 0, 0.30);
  const close = eased(progress, 0.755, 0.835);
  const docking = eased(progress, 0.82, 1);
  const base = pose(width * 0.53, height * 0.51 + (1 - rise) * height * 0.60, scale, 0.17, -0.33, -0.13, 90, rise);
  const destination = pose(dock.x, dock.y, 0.33, 0.12, -0.25, 0.03, 80);
  const housing = blendPose(base, destination, docking);
  const discs = SPREAD.map(([horizontal, offset, size, rx, ry, rz], index) => {
    const variation = (((seed >>> (index * 5)) & 31) - 15) / 75;
    const artworkY = Math.max(height * 0.40, Math.min(height * 0.73, prints.y));
    const drift = eased(progress, 0, 0.22);
    const scattered = pose(width * horizontal, artworkY + offset - drift * 72, size * scale * 0.72, rx, ry, rz + variation, 116 + index);
    const stacking = eased(progress, STACK_ENDS[index] - 0.23, STACK_ENDS[index]);
    const placed = blendPose(scattered, inCase(housing, index), stacking);
    return { ...placed, y: placed.y - Math.sin(stacking * Math.PI) * (30 + 7 * index) };
  });
  return { case: housing, discs, lid: 1 - close, booklet: 0 };
}

function flowScene(layout) {
  const discs = layout.slots.map(({ x, y, width }, index) => pose(x, y, Math.min(0.95, width / 128), 0.04, -0.08, (index - 2) * 0.12, 80));
  return { case: pose(layout.width * 0.52, -100, 0.33, 0, -0.26, 0, 70, 0), discs, lid: 0, booklet: 0 };
}

function pinnedProgress(scroll, section, layout) {
  return interval(scroll, section.top - layout.header, section.top + section.height - layout.height);
}

function technicalScene(scroll, layout) {
  const progress = pinnedProgress(scroll, layout.technical, layout);
  const { width, height, book } = layout;
  const rise = eased(progress, 0, 0.20);
  const spin = eased(progress, 0.18, 0.60);
  const lid = eased(progress, 0.60, 0.73);
  const housing = pose(book.x - 10, book.y + (1 - rise) * Math.min(240, height * 0.28), Math.min(1.96, width / 624), 0.15 + 0.24 * Math.sin(spin * Math.PI), -0.29 + spin * Math.PI * 2, -0.17, 90, rise);
  const discs = SPREAD.map((_, index) => {
    const ejection = eased(progress, 0.70 + index * 0.035, 0.92 + index * 0.02);
    const distance = Math.min(width * 0.09, 100);
    const ejected = pose(housing.x + distance + index * distance * 0.21, housing.y - 132 + index * 54, housing.scale * 0.61, 0.2, 0.32 + index * 0.10, -0.33 + index * 0.11, 130 + index * 7);
    const seated = { ...inCase(housing, index), ry: -0.29, alpha: rise };
    const flight = blendPose({ ...seated, ry: housing.ry }, { ...ejected, ry: ejected.ry + Math.PI * 2 }, ejection);
    return { ...flight, y: flight.y - Math.sin(ejection * Math.PI) * 42 };
  });
  return { case: housing, discs, lid, booklet: 1 };
}

function specsScene(scroll, layout) {
  const { width, letter } = layout;
  const progress = pinnedProgress(scroll, layout.specs, layout);
  const discScale = Math.min(0.86, width / 1510);
  const discs = LETTER_ENTRIES.map((start, index) => {
    const t = interval(progress, start, start + 0.35);
    const distance = smooth(t);
    const edge = eased(t, 0.12, 0.73);
    const fromX = Math.max(width * 0.38, letter.x - 305) - index * 21;
    const intoX = letter.x - 34 + index * 5;
    const fromY = letter.y + 135 + index * 21;
    const intoY = letter.y - 22 + index * 11;
    const alpha = 1 - eased(t, 0.77, 1);
    return pose(blend(fromX, intoX, distance), blend(fromY, intoY, distance) - Math.sin(distance * Math.PI) * 36, discScale, -0.14, blend(-0.18, Math.PI * 0.51, edge), -0.19, 95 + index * 1.5, alpha);
  });
  const insertion = eased(progress, 0.16, 0.40);
  const housing = pose(blend(letter.x - 170, letter.x - 27, insertion), blend(letter.y + 98, letter.y + 13, insertion), 0.43, 0.04, 1.49, 0.05, 75, 0.82 * (1 - eased(insertion, 0.55, 1)));
  return { case: housing, discs, lid: 0, booklet: 1 };
}

export function sceneAt(scroll, layout, seed) {
  const { height, flow, technical, specs } = layout;
  const flowEntry = eased(scroll, flow.top - height * 0.94, flow.top - height * 0.31);
  const technicalEntry = eased(scroll, technical.top - height * 0.88, technical.top - height * 0.31);
  const specsEntry = eased(scroll, specs.top - height * 0.93, specs.top - height * 0.38);

  if (specsEntry === 1) return specsScene(scroll, layout);
  let current;
  if (technicalEntry === 1) {
    current = technicalScene(scroll, layout);
  } else {
    current = flowEntry === 1 ? flowScene(layout) : heroScene(scroll, layout, seed);
    if (flowEntry > 0 && flowEntry < 1) current = blendScenes(current, flowScene(layout), flowEntry);
    if (technicalEntry > 0) current = blendScenes(current, technicalScene(scroll, layout), technicalEntry);
  }
  return specsEntry > 0 ? blendScenes(current, specsScene(scroll, layout), specsEntry) : current;
}
