/** A preview may only approve the suggestions it displayed while their evidence is current. */
export function currentApprovalItems<T extends { id: string; match: object }>(
  requested: readonly T[],
  current: readonly T[],
): T[] | null {
  const byId = new Map(current.map(item => [item.id, item]));
  const result: T[] = [];
  for (const item of requested) {
    const currentItem = byId.get(item.id);
    if (!currentItem || currentItem.match !== item.match) return null;
    result.push(currentItem);
  }
  return result;
}
