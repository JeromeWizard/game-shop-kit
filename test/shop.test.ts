import { expect, test, vi } from 'vitest'
import { Cart, MAX_CART_LINES_PER_SHOP, MAX_LINE_QUANTITY, Shop, type Order } from '../src/index.ts'

const items = [
  { id: 'bread', name: 'Bread', price: 4, image: 'bread.png' },
  { id: 'apron', name: 'Apron', price: 60, image: 'apron.png', max: 1 },
]

function bakery(pay: (order: Order) => Promise<string> | string = () => 'receipt', cart?: Cart<(typeof items)[number]>) {
  return new Shop({ id: 'bakery', name: 'Bakery', items, pay, cart })
}

test('events follow the item from the shelf to the counter to the payment', async () => {
  const shop = bakery()
  const seen: unknown[] = []
  shop.on('item-picked', ({ item, quantity }) => seen.push(['picked', item.image, quantity]))
  shop.on('item-placed', ({ item, quantity }) => seen.push(['placed', item.id, quantity]))
  shop.on('paid', ({ receipt, order }) => seen.push(['paid', receipt, order.lines]))
  shop.pick('bread')
  shop.pick('bread')
  shop.placeOnCounter('bread')
  shop.placeOnCounter('bread')
  shop.pick('bread')
  shop.placeOnCounter()
  await shop.pay()
  expect(seen).toEqual([
    ['picked', 'bread.png', 1],
    ['picked', 'bread.png', 2],
    ['placed', 'bread', 2],
    ['picked', 'bread.png', 3],
    ['placed', 'bread', 1],
    ['paid', 'receipt', [{ id: 'bread', quantity: 3 }]],
  ])
  expect(shop.count).toBe(0)
})

test('a unit taken off the counter and picked again is placed again', () => {
  const shop = bakery()
  const placed = vi.fn()
  shop.on('item-placed', placed)
  shop.pick('bread')
  shop.pick('bread')
  shop.placeOnCounter()
  shop.setQuantity('bread', 1)
  shop.pick('bread')
  shop.placeOnCounter()
  expect(placed.mock.calls.map(([event]) => event.quantity)).toEqual([2, 1])
})

test('a full line and a full cart refuse the pick without an event', () => {
  const picked = vi.fn()
  const shop = bakery()
  shop.on('item-picked', picked)
  expect(shop.pick('apron')).toEqual({ ok: true, quantity: 1 })
  expect(shop.pick('apron')).toEqual({ ok: false, reason: 'line-full' })
  for (let i = 0; i < MAX_LINE_QUANTITY; i++) shop.pick('bread')
  expect(shop.pick('bread')).toEqual({ ok: false, reason: 'line-full' })
  expect(picked).toHaveBeenCalledTimes(1 + MAX_LINE_QUANTITY)

  const many = Array.from({ length: MAX_CART_LINES_PER_SHOP + 1 }, (_, id) => ({ id, name: `Item ${id}`, price: 1 }))
  const store = new Shop({ id: 'store', name: 'Store', items: many, pay: () => null })
  const results = many.map(({ id }) => store.pick(id))
  expect(results.at(-1)).toEqual({ ok: false, reason: 'cart-full' })
})

test('a failed payment keeps the cart and the key; new lines get a new key', async () => {
  const keys: string[] = []
  const failed = vi.fn()
  const shop = bakery(({ checkoutKey }) => {
    keys.push(checkoutKey)
    throw new Error('Not enough money')
  })
  shop.on('payment-failed', failed)
  shop.pick('bread')
  expect(await shop.pay()).toMatchObject({ ok: false, reason: 'failed', error: { message: 'Not enough money' } })
  await shop.pay()
  shop.pick('bread')
  await shop.pay()
  expect(shop.count).toBe(2)
  expect(failed).toHaveBeenCalledTimes(3)
  expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(keys[1]).toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
})

test('buying the same thing again after a payment uses a new key', async () => {
  const keys: string[] = []
  const shop = bakery(({ checkoutKey }) => String(keys.push(checkoutKey)))
  shop.pick('bread')
  await shop.pay()
  shop.pick('bread')
  await shop.pay()
  expect(new Set(keys).size).toBe(2)
})

test('a second pay while the first runs is refused, and items picked meanwhile stay', async () => {
  let finish = (_: string) => {}
  const pay = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)))
  const shop = bakery(pay)
  expect(await shop.pay()).toEqual({ ok: false, reason: 'empty' })
  shop.pick('bread')
  const first = shop.pay()
  expect(shop.paying).toBe(true)
  expect(await shop.pay()).toEqual({ ok: false, reason: 'busy' })
  shop.pick('bread')
  finish('ok')
  expect(await first).toEqual({ ok: true, receipt: 'ok' })
  expect(shop.paying).toBe(false)
  expect(shop.quantityOf('bread')).toBe(1)
  expect(pay).toHaveBeenCalledTimes(1)
})

test('shops given the same cart share it and pay only their own lines', async () => {
  const cart = new Cart<(typeof items)[number]>()
  const orders: Order[] = []
  const a = bakery((order) => String(orders.push(order)), cart)
  const b = new Shop({ id: 'market', name: 'Market', items, pay: () => 'ok', cart })
  a.pick('bread')
  b.pick('bread')
  expect(cart.count).toBe(2)
  await a.pay()
  expect(orders[0]!.lines).toEqual([{ id: 'bread', quantity: 1 }])
  expect(cart.shops.map((shop) => shop.shopId)).toEqual(['market'])
  expect(bakery().cart).not.toBe(cart)
})

test('change fires on each update until unsubscribed, and lines is a new array each time', () => {
  const shop = bakery()
  const changed = vi.fn()
  const off = shop.on('change', changed)
  const before = shop.cart.lines
  shop.pick('bread')
  expect(shop.cart.lines).not.toBe(before)
  shop.setQuantity('bread', 3)
  shop.remove('bread')
  expect(changed).toHaveBeenCalledTimes(3)
  off()
  shop.pick('bread')
  expect(changed).toHaveBeenCalledTimes(3)
})

test('mistakes in the catalogue are thrown at once', () => {
  const shop = (list: Array<{ id: string; name: string; price: number; max?: number }>) => () => new Shop({ id: 's', name: 'S', items: list, pay: () => null })
  const bread = { id: 'bread', name: 'Bread', price: 4 }
  expect(shop([bread, bread])).toThrow('listed twice')
  expect(shop([{ ...bread, price: -1 }])).toThrow('price')
  expect(shop([{ ...bread, price: 1.5 }])).toThrow('price')
  expect(shop([{ ...bread, max: 0 }])).toThrow('max')
  expect(shop([{ ...bread, id: '' }])).toThrow('non-empty')
  expect(() => bakery().pick('sword')).toThrow('does not sell "sword"')
})
