import { MAX_CART_LINES_PER_SHOP, maxQuantity, type ItemId } from './cart.ts'
import { checkCatalog, isItemId } from './catalog.ts'
import type { Order } from './shop.ts'

export type { ItemId, Order }

export type CheckoutErrorCode =
  | 'bad-order'
  | 'unknown-shop'
  | 'unknown-item'
  | 'invalid-quantity'
  | 'already-owned'
  | 'out-of-stock'
  | 'not-enough-money'

export class CheckoutError extends Error {
  override readonly name = 'CheckoutError'

  constructor(
    readonly code: CheckoutErrorCode,
    message: string,
    readonly itemId?: ItemId,
  ) {
    super(message)
  }
}

export interface ServerItem {
  id: ItemId
  price: number
  max?: number
  unique?: boolean
}

export interface Receipt {
  checkoutKey: string
  shopId: string
  lines: Array<{ id: ItemId; quantity: number; unitPrice: number }>
  total: number
}

type Awaitable<T> = T | Promise<T>

export interface CheckoutTransaction {
  findReceipt(checkoutKey: string): Awaitable<Receipt | null | undefined>
  saveReceipt(receipt: Receipt): Awaitable<void>
  debit(amount: number): Awaitable<boolean>
  grant(itemId: ItemId, quantity: number): Awaitable<void>
  owns?(itemId: ItemId): Awaitable<boolean>
  takeStock?(itemId: ItemId, quantity: number): Awaitable<boolean>
}

export interface CheckoutOptions<P> {
  items: (shopId: string) => Awaitable<readonly ServerItem[] | null | undefined>
  transaction: (context: { player: P; shopId: string }, run: (tx: CheckoutTransaction) => Promise<Receipt>) => Promise<Receipt>
}

const CHECKOUT_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseOrder(input: unknown): Order {
  const bad = (message: string) => new CheckoutError('bad-order', message)
  if (typeof input !== 'object' || input === null) throw bad('The order must be an object.')
  const { shopId, checkoutKey, lines } = input as Record<string, unknown>
  if (typeof shopId !== 'string' || shopId === '') throw bad('The order needs a shopId.')
  if (typeof checkoutKey !== 'string' || !CHECKOUT_KEY.test(checkoutKey)) throw bad('The order needs a UUID checkoutKey.')
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_CART_LINES_PER_SHOP) {
    throw bad(`The order needs 1 to ${MAX_CART_LINES_PER_SHOP} lines.`)
  }
  const seen = new Set<ItemId>()
  const parsed = lines.map((line: unknown) => {
    if (typeof line !== 'object' || line === null) throw bad('Each line must be an object.')
    const { id, quantity } = line as Record<string, unknown>
    if (!isItemId(id) || seen.has(id)) throw bad('Each line needs its own item id.')
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 1) throw new CheckoutError('invalid-quantity', 'Each quantity must be a whole number, 1 or more.', id)
    seen.add(id)
    return { id, quantity: quantity as number }
  })
  return { shopId, checkoutKey: checkoutKey.toLowerCase(), lines: parsed }
}

export function createCheckout<P>({ items, transaction }: CheckoutOptions<P>): (player: P, input: unknown) => Promise<Receipt> {
  return async (player, input) => {
    const { shopId, checkoutKey, lines } = parseOrder(input)

    return transaction({ player, shopId }, async (tx) => {
      const paid = await tx.findReceipt(checkoutKey)
      if (paid) return paid

      const sold = await items(shopId)
      if (!sold) throw new CheckoutError('unknown-shop', 'This shop does not exist.')
      const catalog = checkCatalog(sold)
      const priced = lines.map(({ id, quantity }) => {
        const item = catalog.get(id)
        if (!item) throw new CheckoutError('unknown-item', 'This item is not sold here.', id)
        const max = item.unique ? 1 : maxQuantity(item)
        if (quantity > max) throw new CheckoutError('invalid-quantity', `You can buy ${max} of this item at most.`, id)
        return { id, quantity, unitPrice: item.price, unique: item.unique === true }
      })
      const total = priced.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)
      if (!Number.isSafeInteger(total)) throw new CheckoutError('bad-order', 'The total is too large.')

      for (const { id, quantity, unique } of priced) {
        if (unique) {
          if (!tx.owns) throw new Error(`Item ${JSON.stringify(id)} is unique: the transaction needs owns()`)
          if (await tx.owns(id)) throw new CheckoutError('already-owned', 'You already own this item.', id)
        }
        if (tx.takeStock && !(await tx.takeStock(id, quantity))) throw new CheckoutError('out-of-stock', 'This item is out of stock.', id)
      }
      if (!(await tx.debit(total))) throw new CheckoutError('not-enough-money', 'You do not have enough money.')
      for (const { id, quantity } of priced) await tx.grant(id, quantity)

      const receipt: Receipt = { checkoutKey, shopId, lines: priced.map(({ id, quantity, unitPrice }) => ({ id, quantity, unitPrice })), total }
      await tx.saveReceipt(receipt)
      return receipt
    })
  }
}
