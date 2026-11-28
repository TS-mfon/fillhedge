export function initialSqrtPriceX96(unit0, unit1) {
  if (unit0 <= 0n || unit1 <= 0n) throw new Error('Pool price operands must be positive');
  const squared = (unit1 << 192n) / unit0;
  if (squared < 2n) return squared;
  let root = 1n << BigInt(Math.ceil(squared.toString(2).length / 2));
  let next = (root + squared / root) / 2n;
  while (next < root) {
    root = next;
    next = (root + squared / root) / 2n;
  }
  return root;
}
