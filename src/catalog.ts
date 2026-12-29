import type { ItemId, ShopItem } from './cart.ts'

export function isItemId(value: unknown): value is ItemId {
  return (typeof value === 'string' && value.length > 0) || Number.isSafeInteger(value)
}

export function checkCatalog<T extends Omit<ShopItem, 'name'>>(items: readonly T[]): Map<ItemId, T> {
  const byId = new Map<ItemId, T>()
  for (const item of items) {
    const label = JSON.stringify(item.id)
    if (!isItemId(item.id)) throw new Error(`Item id ${label} must be a non-empty string or an integer`)
    if (byId.has(item.id)) throw new Error(`Item ${label} is listed twice`)
    if (!Number.isSafeInteger(item.price) || item.price < 0) throw new Error(`Item ${label} needs a price in whole units, 0 or more`)
    if (item.max !== undefined && (!Number.isSafeInteger(item.max) || item.max < 1)) throw new Error(`Item ${label} needs a max of 1 or more`)
    byId.set(item.id, item)
  }
  return byId
}
