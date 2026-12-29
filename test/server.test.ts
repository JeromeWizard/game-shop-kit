import { expect, test } from 'vitest'
import { createMemoryServer } from '../example/memory-server.ts'
import { Shop } from '../src/index.ts'
import { createCheckout, parseOrder } from '../src/server.ts'

const KEY = '3f0c1c52-6a53-4d0e-9d6b-0f4e5f6a7b8c'
const KEY_2 = '3f0c1c52-6a53-4d0e-9d6b-0f4e5f6a7b8d'

function server(money = 100) {
  return createMemoryServer(
    {
      bakery: [
        { id: 'bread', price: 4 },
        { id: 'cake', price: 12 },
        { id: 'apron', price: 60, unique: true },
      ],
    },
    money,
    [['cake', 2]],
  )
}

function order(lines: unknown, checkoutKey = KEY) {
  return { shopId: 'bakery', checkoutKey, lines }
}

test('the price comes from the server, never from the order', async () => {
  const s = server()
  const receipt = await s.checkout('p1', order([{ id: 'bread', quantity: 2, price: 0, unitPrice: 0 }]))
  expect(receipt).toEqual({ checkoutKey: KEY, shopId: 'bakery', lines: [{ id: 'bread', quantity: 2, unitPrice: 4 }], total: 8 })
  expect(s.state.money).toBe(92)
  expect(s.state.inventory.get('bread')).toBe(2)
})

test('the same key sent twice, even at the same time, charges once', async () => {
  const s = server()
  const sent = order([{ id: 'bread', quantity: 2 }])
  const [first, second] = await Promise.all([s.checkout('p1', sent), s.checkout('p1', { ...sent, checkoutKey: KEY.toUpperCase() })])
  expect(second).toEqual(first)
  expect(s.state.debits).toEqual([8])
  expect(s.state.inventory.get('bread')).toBe(2)
})

test('a refused basket takes nothing: no money, no stock, no item, and the key can be used again', async () => {
  const s = server(15)
  await expect(s.checkout('p1', order([{ id: 'cake', quantity: 2 }]))).rejects.toMatchObject({ code: 'not-enough-money' })
  expect(s.state).toMatchObject({ money: 15, debits: [] })
  expect(s.state.stock.get('cake')).toBe(2)
  expect(s.state.inventory.size).toBe(0)
  await s.checkout('p1', order([{ id: 'cake', quantity: 1 }]))
  expect(s.state.money).toBe(3)
})

test('exact money is enough', async () => {
  const s = server(4)
  await s.checkout('p1', order([{ id: 'bread', quantity: 1 }]))
  expect(s.state.money).toBe(0)
})

test('stock, unique items, unknown items and shops are refused', async () => {
  const s = server(500)
  await expect(s.checkout('p1', order([{ id: 'cake', quantity: 3 }]))).rejects.toMatchObject({ code: 'out-of-stock', itemId: 'cake' })
  await expect(s.checkout('p1', order([{ id: 'apron', quantity: 2 }]))).rejects.toMatchObject({ code: 'invalid-quantity' })
  await expect(s.checkout('p1', order([{ id: 'bread', quantity: 21 }]))).rejects.toMatchObject({ code: 'invalid-quantity' })
  await expect(s.checkout('p1', order([{ id: 'sword', quantity: 1 }]))).rejects.toMatchObject({ code: 'unknown-item' })
  await expect(s.checkout('p1', { ...order([{ id: 'bread', quantity: 1 }]), shopId: 'constructor' })).rejects.toMatchObject({ code: 'unknown-shop' })
  await s.checkout('p1', order([{ id: 'apron', quantity: 1 }]))
  await expect(s.checkout('p1', order([{ id: 'apron', quantity: 1 }], KEY_2))).rejects.toMatchObject({ code: 'already-owned' })
  expect(s.state.debits).toEqual([60])
})

test('a unique item without owns() is a setup mistake, not a free pass', async () => {
  const checkout = createCheckout<string>({
    items: () => [{ id: 'apron', price: 1, unique: true }],
    transaction: (_context, run) => run({ findReceipt: () => null, saveReceipt: () => {}, debit: () => true, grant: () => {} }),
  })
  await expect(checkout('p1', order([{ id: 'apron', quantity: 1 }]))).rejects.toThrow('needs owns()')
})

test('a malformed order is refused before the transaction', () => {
  const line = { id: 'bread', quantity: 1 }
  const bad = [
    null,
    'x',
    {},
    order([line], 'not-a-uuid'),
    order([]),
    order('x'),
    order([line, line]),
    order([null]),
    order([{ id: {}, quantity: 1 }]),
    order([{ id: 1.5, quantity: 1 }]),
    order([{ id: 'bread', quantity: 0 }]),
    order([{ id: 'bread', quantity: -1 }]),
    order([{ id: 'bread', quantity: 1.5 }]),
    order([{ id: 'bread', quantity: '1' }]),
    order(Array.from({ length: 51 }, (_, id) => ({ id, quantity: 1 }))),
  ]
  for (const input of bad) expect(() => parseOrder(input), JSON.stringify(input)).toThrow()
})

test('an answer lost after the debit: the shop retries and pays once', async () => {
  const s = server()
  let lose = true
  const shop = new Shop({
    id: 'bakery',
    name: 'Bakery',
    items: [{ id: 'bread', name: 'Bread', price: 4 }],
    pay: async (sent) => {
      const receipt = await s.checkout('p1', sent)
      if (lose) throw new Error('Connection lost')
      return receipt
    },
  })
  shop.pick('bread')
  expect((await shop.pay()).ok).toBe(false)
  expect(s.state.money).toBe(96)
  lose = false
  expect((await shop.pay()).ok).toBe(true)
  expect(s.state.debits).toEqual([4])
  expect(shop.count).toBe(0)
})
