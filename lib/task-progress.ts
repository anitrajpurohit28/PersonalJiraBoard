export function readCompletionPercent(value: unknown): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) {
    throw Object.assign(new Error("Choose a completion percentage from 0 to 100."), { status: 400 });
  }
  return value;
}
