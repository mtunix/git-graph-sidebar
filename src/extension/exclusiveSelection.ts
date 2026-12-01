/** Next selection of a multi-select in which each `exclusive` item excludes every other item; the newest pick wins. */
export function exclusiveSelection<T>(previous: readonly T[], selection: readonly T[], exclusive: readonly T[]): readonly T[] {
  const added = selection.filter((item) => !previous.includes(item));
  const addedExclusive = added.find((item) => exclusive.includes(item));
  if (addedExclusive !== undefined) {
    return [addedExclusive];
  }
  return added.length > 0 ? selection.filter((item) => !exclusive.includes(item)) : selection;
}
