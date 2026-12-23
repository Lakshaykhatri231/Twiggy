/** A word list looked up with words people type. A plain object also "contains" words such as "constructor". */
export function dictionary<T>(entries: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}
