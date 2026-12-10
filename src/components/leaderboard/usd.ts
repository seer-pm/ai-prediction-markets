/** The winner's money format (deep.js fmt.usd): whole dollars from $1,000, cents below */
export function usd(value: number): string {
  const a = Math.abs(value);
  return "$" + a.toLocaleString("en-US", a >= 1000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
