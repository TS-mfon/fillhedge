import assert from "node:assert/strict";
import { test } from "node:test";
import { sceneAt } from "../app/landing/choreography.js";
import { scatterLetters, wordsInView } from "../app/landing/type-layout.js";

const viewport = { width: 1440, height: 900, header: 68 };
const hero = { top: 0, height: 2340 };
const flow = { top: 2340, height: 860 };
const technical = { top: 3200, height: 2160 };
const specs = { top: 5360, height: 4050 };
const dock = { x: 1090, y: 820 };
const book = { x: 1100, y: 450 };
const letter = { x: 1110, y: 592 };
const layout = {
  ...viewport, hero, flow, technical, specs, dock, book, letter,
  prints: { x: 720, y: 480 },
  slots: [170, 445, 720, 995, 1270].map((x) => ({ x, y: 440, width: 126 })),
};

test("hero discs start dispersed, stack before the lid closes, and travel with the case to the CTA", () => {
  const at = (progress) => sceneAt((hero.height - viewport.height) * progress, layout, 5);
  assert.equal(at(0).discs.length, 5);
  assert.equal(new Set(at(0).discs.map((disc) => disc.x)).size, 5);
  assert.equal(at(0).case.alpha, 0);
  const stacked = at(0.75);
  assert(stacked.discs.every((disc) => disc.x === stacked.case.x && disc.y === stacked.case.y));
  assert.equal(stacked.lid, 1);
  assert.equal(at(0.84).lid, 0);
  assert.equal(at(1).case.x, dock.x);
  assert.equal(at(1).case.y, dock.y);
});

test("the five discs align with their flow cards", () => {
  const row = sceneAt(flow.top, layout, 5);
  assert.equal(row.case.alpha, 0);
  assert.deepEqual(row.discs.map(({ x, y }) => ({ x, y })), layout.slots.map(({ x, y }) => ({ x, y })));
});

test("overlapping flow and technical transitions stay continuous in a tall viewport", () => {
  const tall = {
    ...layout, height: 1800,
    hero: { top: 0, height: 4680 },
    flow: { top: 4680, height: 860 },
    technical: { top: 5540, height: 4320 },
    specs: { top: 9860, height: 8100 },
  };
  const overlap = tall.technical.top - tall.height * 0.88;
  const before = sceneAt(overlap - 0.1, tall, 3).discs;
  const after = sceneAt(overlap + 0.1, tall, 3).discs;
  assert(before.every((disc, index) => Math.hypot(disc.x - after[index].x, disc.y - after[index].y) < 1));
});

test("the technical case opens after the spin and ejects staggered discs", () => {
  const start = technical.top - viewport.header;
  const duration = technical.height - viewport.height + viewport.header;
  const at = (t) => sceneAt(start + t * duration, layout, 7);
  assert.equal(at(0.56).lid, 0);
  assert(at(0.51).case.ry > at(0.24).case.ry);
  assert.equal(at(0.76).lid, 1);
  assert(at(0.8).discs[0].x > at(0.8).discs[4].x);
});

test("specs feed the discs edge-first into the letter in order", () => {
  const start = specs.top - viewport.header;
  const duration = specs.height - viewport.height + viewport.header;
  const first = sceneAt(start + 0.31 * duration, layout, 1);
  assert(first.discs[0].ry > 1.4);
  assert(first.discs[0].x > first.discs[4].x);
  assert(first.discs[4].x < letter.x && first.discs[4].y > letter.y);
  const final = sceneAt(start + duration, layout, 1);
  assert(final.discs.every((disc) => disc.alpha === 0));
  assert.equal(final.case.alpha, 0);
});

test("the artwork seed changes the initial disc poses reproducibly", () => {
  const first = sceneAt(0, layout, 3).discs;
  assert.deepEqual(first, sceneAt(0, layout, 3).discs);
  assert.notDeepEqual(first, sceneAt(0, layout, 7).discs);
});

test("the technical notes change the letters in a stable seeded layout", () => {
  const relay = scatterLetters("Relay", 7, 18);
  const limits = scatterLetters("Limits", 7, 18);
  const positions = (letters) => letters.map(({ x, y }) => ({ x, y }));
  assert.deepEqual(positions(relay), positions(limits));
  assert.notDeepEqual(relay, limits);
  assert.notDeepEqual(positions(relay), positions(scatterLetters("Relay", 3, 18)));
  assert(relay.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
});

test("the lede words reveal progressively while scrolling into view", () => {
  assert.equal(wordsInView(950, 1000, 12), 0);
  assert(wordsInView(720, 1000, 12) > 0 && wordsInView(720, 1000, 12) < 12);
  assert.equal(wordsInView(400, 1000, 12), 12);
});
