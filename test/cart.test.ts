import { expect, test } from 'vitest'
import {
  addToCart,
  cartByShop,
  cartCount,
  cartTotal,
  checkoutLines,
  MAX_CART_LINES_PER_SHOP,
  MAX_LINE_QUANTITY,
  quantityInCart,
  removeLine,
  removePaid,
  removeShop,
  setQuantity,
  type CartLine,
  type ItemId,
  type ShopItem,
} from '../src/index.ts'

function item(id: ItemId, price = 10, max?: number): ShopItem {
  return { id, name: `Item ${id}`, price, max }
}

test('adding the same item twice in one shop makes one line of two', () => {
  let lines: CartLine[] = []
  lines = addToCart(lines, 'greengrocer', 'Greengrocer', item(1))
  lines = addToCart(lines, 'greengrocer', 'Greengrocer', item(1))
  expect(lines).toHaveLength(1)
  expect(quantityInCart(lines, 'greengrocer', 1)).toBe(2)
})

test('item ids can be strings, and "1" is not 1', () => {
  let lines = addToCart<ShopItem>([], 'a', 'A', item('bread', 4))
  lines = addToCart(lines, 'a', 'A', item('bread', 4))
  lines = addToCart(lines, 'a', 'A', item('1'))
  lines = addToCart(lines, 'a', 'A', item(1))
  expect(checkoutLines(lines, 'a')).toEqual([
    { id: 'bread', quantity: 2 },
    { id: '1', quantity: 1 },
    { id: 1, quantity: 1 },
  ])
})

test('the same item from two shops stays two lines, each paid at its own shop', () => {
  let lines: CartLine[] = []
  lines = addToCart(lines, 'greengrocer', 'Greengrocer', item(1, 4))
  lines = addToCart(lines, 'farm_stall', 'Farm stall', item(1, 3))
  lines = addToCart(lines, 'greengrocer', 'Greengrocer', item(2, 7))
  expect(cartByShop(lines).map((shop) => [shop.shopId, shop.lines.length, shop.total])).toEqual([
    ['greengrocer', 2, 11],
    ['farm_stall', 1, 3],
  ])
  expect(checkoutLines(lines, 'greengrocer')).toEqual([
    { id: 1, quantity: 1 },
    { id: 2, quantity: 1 },
  ])
  expect(cartTotal(lines)).toBe(14)
  expect(cartCount(lines)).toBe(3)
})

test('an item with a max stops there, other items stop at the line cap', () => {
  let lines = addToCart<ShopItem>([], 'clothes', 'Clothes', item(5, 50, 1))
  lines = addToCart(lines, 'clothes', 'Clothes', item(5, 50, 1))
  expect(quantityInCart(lines, 'clothes', 5)).toBe(1)
  lines = setQuantity(addToCart(lines, 'greengrocer', 'Greengrocer', item(1)), 'greengrocer', 1, 999)
  expect(quantityInCart(lines, 'greengrocer', 1)).toBe(MAX_LINE_QUANTITY)
})

test('a quantity under one removes the line, remove and removeShop drop lines', () => {
  let lines = addToCart(addToCart<ShopItem>([], 'a', 'A', item(1)), 'b', 'B', item(2))
  expect(setQuantity(lines, 'a', 1, 0)).toHaveLength(1)
  expect(setQuantity(lines, 'a', 1, 0.5)).toHaveLength(1)
  expect(() => setQuantity(lines, 'a', 1, NaN)).toThrow(RangeError)
  expect(removeLine(lines, 'b', 2).map((l) => l.shopId)).toEqual(['a'])
  lines = addToCart(lines, 'a', 'A', item(3))
  expect(removeShop(lines, 'a').map((l) => l.shopId)).toEqual(['b'])
})

test('a shop holds at most the line cap the server accepts', () => {
  let lines: CartLine[] = []
  for (let id = 1; id <= MAX_CART_LINES_PER_SHOP + 1; id++) lines = addToCart(lines, 'a', 'A', item(id))
  expect(lines).toHaveLength(MAX_CART_LINES_PER_SHOP)
  expect(addToCart(lines, 'b', 'B', item(1))).toHaveLength(MAX_CART_LINES_PER_SHOP + 1)
})

test('paid units leave the cart, units added meanwhile and other shops stay', () => {
  let lines = addToCart(addToCart<ShopItem>([], 'a', 'A', item(1)), 'b', 'B', item(1))
  lines = setQuantity(lines, 'a', 1, 3)
  expect(removePaid(lines, 'a', [{ id: 1, quantity: 2 }]).map((l) => [l.shopId, l.quantity])).toEqual([
    ['a', 1],
    ['b', 1],
  ])
  expect(removePaid(lines, 'a', [{ id: 1, quantity: 3 }]).map((l) => l.shopId)).toEqual(['b'])
})
