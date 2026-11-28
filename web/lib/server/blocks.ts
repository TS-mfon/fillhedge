export async function firstBlockAtOrAfter(
  start: bigint,
  tip: bigint,
  timestamp: bigint,
  readTimestamp: (number: bigint) => Promise<bigint>,
) {
  let low = start;
  let high = tip;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (await readTimestamp(mid) < timestamp) low = mid + 1n;
    else high = mid;
  }

  return low;
}
