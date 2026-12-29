export const MAX_CART_LINES_PER_SHOP = 50
export const MAX_LINE_QUANTITY = 20

export type ItemId = string | number

export interface ShopItem {
  id: ItemId
  name: string
  price: number
  max?: number
}

export interface CartLine<T extends ShopItem = ShopItem> {
  shopId: string
  shopName: string
  item: T
  quantity: number
  placed: number
}

export interface CartShop<T extends ShopItem = ShopItem> {
  shopId: string
  shopName: string
  lines: CartLine<T>[]
  total: number
}

export interface OrderLine {
  id: ItemId
  quantity: number
}

function sameLine(line: CartLine, shopId: string, itemId: ItemId): boolean {
  return line.shopId === shopId && line.item.id === itemId
}

export function maxQuantity(item: Pick<ShopItem, 'max'>): number {
  return item.max ?? MAX_LINE_QUANTITY
}

export function quantityInCart(lines: readonly CartLine[], shopId: string, itemId: ItemId): number {
  return lines.find((line) => sameLine(line, shopId, itemId))?.quantity ?? 0
}

export function addToCart<T extends ShopItem>(lines: readonly CartLine<T>[], shopId: string, shopName: string, item: T): CartLine<T>[] {
  const quantity = quantityInCart(lines, shopId, item.id)
  if (quantity > 0) return setQuantity(lines, shopId, item.id, quantity + 1)
  if (lines.filter((line) => line.shopId === shopId).length >= MAX_CART_LINES_PER_SHOP) return [...lines]
  return [...lines, { shopId, shopName, item, quantity: 1, placed: 0 }]
}

export function setQuantity<T extends ShopItem>(lines: readonly CartLine<T>[], shopId: string, itemId: ItemId, quantity: number): CartLine<T>[] {
  if (Number.isNaN(quantity)) throw new RangeError('The quantity must be a number')
  const wanted = Math.floor(quantity)
  if (wanted <= 0) return removeLine(lines, shopId, itemId)
  return lines.map((line) => {
    if (!sameLine(line, shopId, itemId)) return line
    const next = Math.min(wanted, maxQuantity(line.item))
    return { ...line, quantity: next, placed: Math.min(line.placed, next) }
  })
}

export function removeLine<T extends ShopItem>(lines: readonly CartLine<T>[], shopId: string, itemId: ItemId): CartLine<T>[] {
  return lines.filter((line) => !sameLine(line, shopId, itemId))
}

export function removeShop<T extends ShopItem>(lines: readonly CartLine<T>[], shopId: string): CartLine<T>[] {
  return lines.filter((line) => line.shopId !== shopId)
}

export function removePaid<T extends ShopItem>(lines: readonly CartLine<T>[], shopId: string, paid: readonly OrderLine[]): CartLine<T>[] {
  return lines.flatMap((line) => {
    const bought = line.shopId === shopId ? (paid.find(({ id }) => id === line.item.id)?.quantity ?? 0) : 0
    if (bought === 0) return [line]
    const quantity = line.quantity - bought
    return quantity > 0 ? [{ ...line, quantity, placed: Math.max(0, line.placed - bought) }] : []
  })
}

export function lineTotal(line: CartLine): number {
  return line.item.price * line.quantity
}

export function cartByShop<T extends ShopItem>(lines: readonly CartLine<T>[]): CartShop<T>[] {
  const shops = new Map<string, CartShop<T>>()
  for (const line of lines) {
    let shop = shops.get(line.shopId)
    if (!shop) {
      shop = { shopId: line.shopId, shopName: line.shopName, lines: [], total: 0 }
      shops.set(line.shopId, shop)
    }
    shop.lines.push(line)
    shop.total += lineTotal(line)
  }
  return [...shops.values()]
}

export function cartCount(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0)
}

export function cartTotal(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0)
}

export function checkoutLines(lines: readonly CartLine[], shopId: string): OrderLine[] {
  return lines.filter((line) => line.shopId === shopId).map((line) => ({ id: line.item.id, quantity: line.quantity }))
}
