/** Older trade forms displayed the available balance rounded to three decimal places. */
export function exceedsAvailableShares(sold: number, held: number): boolean {
    if (sold <= held + 1e-9) return false;
    return sold !== Number(held.toFixed(3));
}
