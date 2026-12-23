// The sale and its idempotent retry consume only one unit in total.
export function proofProduct(catalog) {
  if (!Array.isArray(catalog)) throw new Error('Cannot verify sale: invalid catalog response');
  const available = catalog.filter(p => typeof p?.id === 'string' && /^[\w.-]+$/.test(p.id) &&
    Number.isFinite(p.stock) && p.stock >= 1 && !p.outOfStock);
  const units = available.filter(p => !['kg', 'g', 'lb'].includes(p.unit));
  const item = units.find(p => p.categoryId === 'accessories') ?? units[0] ?? available[0];
  if (!item) throw new Error('Cannot verify sale: no valid product with one unit available');
  return item.id;
}
