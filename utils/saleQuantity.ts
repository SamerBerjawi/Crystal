/**
 * A sale a hair above the held units (a balance shown rounded, e.g. 0.566 for 0.565786) closes the position;
 * callers clamp the remainder to zero. Only a real oversell is skipped.
 */
export function exceedsAvailableShares(sold: number, held: number): boolean {
    return sold > held + Math.max(0.0005, held * 0.001) + 1e-9;
}
