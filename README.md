# game-shop-kit

Shops for web games: the player picks items from a shelf, changes quantities in a cart, and pays at a counter.

- **No screen and no 3D code.** The library keeps the cart, applies the rules and sends events. Your game draws the screen (Vue, React, plain HTML) and the animations (Three.js, Babylon, 2D).
- **No network calls.** Your game supplies the items, the prices and the payment function.
- **A server check** for Node: prices from your catalogue, stock, unique items, and a key that stops a retried payment from charging twice.

No dependencies.

## Install

```bash
npm install game-shop-kit
```

| Import | Contents |
|---|---|
| `game-shop-kit` | `Shop`, `Cart`, and the pure cart functions (`addToCart`, `setQuantity`, `cartByShop`...) |
| `game-shop-kit/server` | `createCheckout`, `parseOrder`, `CheckoutError` |

### With a coding agent

`llms.txt` ships in the package: setup, cart screen, server payment and the mistakes to avoid, written for agents such as Claude Code.
Paste this in your project:

```text
Install game-shop-kit, read node_modules/game-shop-kit/llms.txt, then add a shop to this game with its cart screen and
its payment on the server.
```

## Quick start

```ts
import { Shop } from 'game-shop-kit'

const shop = new Shop({
  id: 'bakery',
  name: 'Bakery',
  items: [
    { id: 'bread', name: 'Bread', price: 4 },
    { id: 'apron', name: 'Apron', price: 60, max: 1 },
  ],
  pay: async (order) => {
    const response = await fetch('/shop/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order),
    })
    if (!response.ok) throw new Error(await response.text())
    return response.json()
  },
})

shop.on('item-picked', ({ item }) => animateFromShelf(item.id))
shop.on('item-placed', ({ item, quantity }) => animateToCounter(item.id, quantity))
shop.on('paid', ({ receipt }) => showReceipt(receipt))
shop.on('payment-failed', ({ error }) => showMessage(error))

shop.pick('bread')
shop.placeOnCounter()
await shop.pay()
```

## The catalogue

| Field | Type | Rule |
|---|---|---|
| `id` | string or integer | Unique in the shop. `1` and `'1'` are two different items. |
| `name` | string | |
| `price` | integer | 0 or more, in the smallest unit of your money. |
| `max` | integer, optional | Most units in one cart. 20 by default; use 1 for a unique item. |

Add any field you need (picture, model, description): events and cart lines give you your own item back, with its type. A mistake in the catalogue throws an error in the constructor. A shop holds 50 different items in the cart at most.

The cart keeps the price an item had when the player picked it. If your prices change, the server charges its own price.

## Actions

| Call | Effect |
|---|---|
| `shop.pick(id)` | Adds one. Returns `{ ok: true, quantity }`, or `{ ok: false, reason }` with `line-full` or `cart-full`. |
| `shop.placeOnCounter(id?)` | Puts on the counter the units that are not there yet: one item, or all of them. Optional: `pay()` works without it. |
| `shop.setQuantity(id, n)` | Changes the quantity, up to `max`. Under 1, the line goes away. |
| `shop.remove(id)` | Removes the line. |
| `shop.pay()` | Calls your `pay`. Returns `{ ok: true, receipt }`, or `{ ok: false, reason }` with `empty`, `busy` or `failed`. |

Read `shop.lines`, `shop.count`, `shop.total`, `shop.paying` and `shop.quantityOf(id)`. Each line holds `item`, `quantity` and `placed` (units on the counter).

## Events

`shop.on(type, listener)` returns a function that stops the listener.

| Event | Data | When |
|---|---|---|
| `item-picked` | `item`, `quantity` now in the cart | `pick()` added one |
| `item-placed` | `item`, `quantity` just placed | `placeOnCounter()`, once per item |
| `paid` | `order`, `receipt` returned by your `pay` | the payment worked, the paid items left the cart |
| `payment-failed` | `order`, `error` thrown by your `pay` | the cart is kept |
| `change` | none | the cart or `paying` changed: redraw |

No event is sent when an item is taken out of the cart: listen to `change` and read `shop.lines`.

## Several shops, a cashier or a zone

Give the same `Cart` to several shops for one cart grouped by shop. Without it, each shop has its own.

```ts
const cart = new Cart()
const bakery = new Shop({ id: 'bakery', name: 'Bakery', items, pay, cart })
const market = new Shop({ id: 'market', name: 'Market', items: others, pay, cart })

cart.shops
cart.total
```

Each shop pays only its own lines. Your game decides where the player can pay: call `shop.pay()` when they stand near your NPC or inside your zone.

## Screens

`cart.lines` is a new array after each change, so it fits React and Vue.

```tsx
const lines = useSyncExternalStore(shop.cart.onChange, () => shop.cart.lines)
const paying = useSyncExternalStore(shop.cart.onChange, () => shop.paying)
```

```ts
const lines = shallowRef(shop.cart.lines)
onUnmounted(shop.on('change', () => (lines.value = shop.cart.lines)))
```

## Money and inventory: the server check

A player can change anything in their browser. The order holds only item ids, quantities and a key, never a price. Check it on your server:

```ts
import { CheckoutError, createCheckout } from 'game-shop-kit/server'

const checkout = createCheckout<number>({
  items: (shopId) => catalogue[shopId],
  transaction: ({ player, shopId }, run) =>
    db.transaction(async (sql) => {
      await sql.lockPlayer(player)
      return run({
        findReceipt: (key) => sql.findReceipt(player, key),
        saveReceipt: (receipt) => sql.insertReceipt(player, receipt),
        debit: (amount) => sql.takeMoney(player, amount),
        grant: (itemId, quantity) => sql.addItem(player, itemId, quantity),
        owns: (itemId) => sql.hasItem(player, itemId),
        takeStock: (itemId, quantity) => sql.takeStock(shopId, itemId, quantity),
      })
    }),
})

try {
  const receipt = await checkout(playerId, orderFromTheClient)
} catch (error) {
  if (error instanceof CheckoutError) reply(422, { code: error.code, message: error.message })
  else throw error
}
```

`sql.*` stands for your own queries. Rules for them:

1. `transaction` must undo everything when `run` throws. That is what makes a refused basket free.
2. Lock the player's row first, so two payments of one player run one after the other.
3. Store receipts with a unique constraint on (player, checkout key).
4. `debit` returns `false`, and takes nothing, when the player has too little money.
5. `takeStock` returns `false` when too few are left. Do it in one query (`UPDATE ... WHERE stock >= n`), because players share the stock. Leave it out if stock is unlimited.
6. `owns` is required when an item has `unique: true`.

Server items are `{ id, price, max?, unique? }`. For several currencies, choose the wallet from `shopId` in `transaction`.

The server check does not know where the player is. Check on your server that they stand at the cashier before you call `checkout`.

Error codes: `bad-order`, `unknown-shop`, `unknown-item`, `invalid-quantity`, `already-owned`, `out-of-stock`, `not-enough-money`.

### Why a payment never charges twice

`shop.pay()` sends a `checkoutKey`. If the answer is lost, the cart is kept, and the next `pay()` with the same lines sends the same key. The server finds the first receipt and returns it, without a second charge. Changed lines, or a finished payment, get a new key.

If the player changes the cart after a lost answer, the next payment is a new purchase.

## Example

```bash
git clone https://github.com/JeromeWizard/game-shop-kit.git
cd game-shop-kit
npm install
npm run dev
```

A small Three.js shop with four items and a cashier. The hat costs more than you have, and "Lose the next payment answer" shows a retry that charges once. `example/memory-server.ts` is a complete in-memory transaction, useful for a solo game too.

## License

MIT
