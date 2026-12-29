import {
  addToCart,
  cartByShop,
  cartCount,
  cartTotal,
  checkoutLines,
  quantityInCart,
  removeLine,
  removePaid,
  setQuantity,
  type CartLine,
  type CartShop,
  type ItemId,
  type OrderLine,
  type ShopItem,
} from './cart.ts'
import { checkCatalog } from './catalog.ts'

declare const crypto: { getRandomValues(bytes: Uint8Array): Uint8Array }

export class Cart<T extends ShopItem = ShopItem> {
  private current: readonly CartLine<T>[] = []
  private readonly listeners = new Set<() => void>()

  get lines(): readonly CartLine<T>[] {
    return this.current
  }

  get shops(): CartShop<T>[] {
    return cartByShop(this.current)
  }

  get count(): number {
    return cartCount(this.current)
  }

  get total(): number {
    return cartTotal(this.current)
  }

  replace(lines: readonly CartLine<T>[]): void {
    this.current = lines
    this.notify()
  }

  notify(): void {
    for (const listener of [...this.listeners]) listener()
  }

  readonly onChange = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

export interface Order {
  shopId: string
  checkoutKey: string
  lines: OrderLine[]
}

export interface ShopEvents<T extends ShopItem, R> {
  'item-picked': { item: T; quantity: number }
  'item-placed': { item: T; quantity: number }
  paid: { order: Order; receipt: R }
  'payment-failed': { order: Order; error: unknown }
  change: undefined
}

export type PickResult = { ok: true; quantity: number } | { ok: false; reason: 'line-full' | 'cart-full' }

export type PayResult<R> = { ok: true; receipt: R } | { ok: false; reason: 'empty' | 'busy' } | { ok: false; reason: 'failed'; error: unknown }

export interface ShopOptions<T extends ShopItem, R> {
  id: string
  name: string
  items: readonly T[]
  pay: (order: Order) => Promise<R> | R
  cart?: Cart<T>
}

type Listeners<T extends ShopItem, R> = { [K in Exclude<keyof ShopEvents<T, R>, 'change'>]: Set<(event: ShopEvents<T, R>[K]) => void> }

export class Shop<T extends ShopItem = ShopItem, R = unknown> {
  readonly id: string
  readonly name: string
  readonly cart: Cart<T>
  private readonly items: ReadonlyMap<ItemId, T>
  private readonly charge: ShopOptions<T, R>['pay']
  private readonly listeners: Listeners<T, R> = { 'item-picked': new Set(), 'item-placed': new Set(), paid: new Set(), 'payment-failed': new Set() }
  private attempt: { key: string; lines: string } | null = null
  private inFlight = false

  constructor({ id, name, items, pay, cart = new Cart<T>() }: ShopOptions<T, R>) {
    this.id = id
    this.name = name
    this.items = checkCatalog(items)
    this.charge = pay
    this.cart = cart
  }

  get lines(): CartLine<T>[] {
    return this.cart.lines.filter((line) => line.shopId === this.id)
  }

  get count(): number {
    return cartCount(this.lines)
  }

  get total(): number {
    return cartTotal(this.lines)
  }

  get paying(): boolean {
    return this.inFlight
  }

  item(itemId: ItemId): T {
    const item = this.items.get(itemId)
    if (!item) throw new Error(`Shop "${this.id}" does not sell ${JSON.stringify(itemId)}`)
    return item
  }

  quantityOf(itemId: ItemId): number {
    return quantityInCart(this.cart.lines, this.id, itemId)
  }

  on<K extends keyof ShopEvents<T, R>>(type: K, listener: (event: ShopEvents<T, R>[K]) => void): () => void {
    if (type === 'change') return this.cart.onChange(() => listener(undefined as ShopEvents<T, R>[K]))
    const listeners = this.listeners[type as Exclude<K, 'change'>] as Set<typeof listener>
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  pick(itemId: ItemId): PickResult {
    const item = this.item(itemId)
    const before = this.quantityOf(itemId)
    const lines = addToCart(this.cart.lines, this.id, this.name, item)
    const quantity = quantityInCart(lines, this.id, itemId)
    if (quantity === before) return { ok: false, reason: before === 0 ? 'cart-full' : 'line-full' }
    this.cart.replace(lines)
    this.emit('item-picked', { item, quantity })
    return { ok: true, quantity }
  }

  placeOnCounter(itemId?: ItemId): void {
    const waiting = this.lines.filter((line) => line.placed < line.quantity && (itemId === undefined || line.item.id === itemId))
    if (waiting.length === 0) return
    this.cart.replace(this.cart.lines.map((line) => (waiting.includes(line) ? { ...line, placed: line.quantity } : line)))
    for (const { item, quantity, placed } of waiting) this.emit('item-placed', { item, quantity: quantity - placed })
  }

  setQuantity(itemId: ItemId, quantity: number): void {
    this.cart.replace(setQuantity(this.cart.lines, this.id, itemId, quantity))
  }

  remove(itemId: ItemId): void {
    this.cart.replace(removeLine(this.cart.lines, this.id, itemId))
  }

  async pay(): Promise<PayResult<R>> {
    if (this.inFlight) return { ok: false, reason: 'busy' }
    const lines = checkoutLines(this.cart.lines, this.id)
    if (lines.length === 0) return { ok: false, reason: 'empty' }
    const order: Order = { shopId: this.id, checkoutKey: this.keyFor(lines), lines }
    this.inFlight = true
    this.cart.notify()
    let receipt: R
    try {
      receipt = await this.charge(order)
    } catch (error) {
      this.inFlight = false
      this.cart.notify()
      this.emit('payment-failed', { order, error })
      return { ok: false, reason: 'failed', error }
    }
    this.inFlight = false
    this.attempt = null
    this.cart.replace(removePaid(this.cart.lines, this.id, lines))
    this.emit('paid', { order, receipt })
    return { ok: true, receipt }
  }

  private keyFor(lines: OrderLine[]): string {
    const content = JSON.stringify(lines)
    if (this.attempt?.lines !== content) this.attempt = { key: uuid(), lines: content }
    return this.attempt.key
  }

  private emit<K extends Exclude<keyof ShopEvents<T, R>, 'change'>>(type: K, event: ShopEvents<T, R>[K]): void {
    for (const listener of [...this.listeners[type]]) listener(event)
  }
}

function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
