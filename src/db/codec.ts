export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function packTimes(times: number[]): string {
  let last = 0;
  return [...times]
    .sort((a, b) => a - b)
    .map((t) => {
      const step = (t - last).toString(36);
      last = t;
      return step;
    })
    .join(',');
}

export function unpackTimes(packed: string): number[] {
  if (!packed) return [];
  let last = 0;
  return packed.split(',').map((step) => (last += parseInt(step, 36)));
}
