import { createCheckout, type ItemId, type Receipt, type ServerItem } from '../src/server.ts'

export interface MemoryState {
  money: number
  inventory: Map<ItemId, number>
  stock: Map<ItemId, number>
  receipts: Map<string, Receipt>
  debits: number[]
}

export function createMemoryServer(shops: Record<string, readonly ServerItem[]>, money: number, stock: ReadonlyArray<[ItemId, number]> = []) {
  let state: MemoryState = { money, inventory: new Map(), stock: new Map(stock), receipts: new Map(), debits: [] }
  let queue: Promise<unknown> = Promise.resolve()

  const checkout = createCheckout<string>({
    items: (shopId) => (Object.hasOwn(shops, shopId) ? shops[shopId] : null),
    transaction: (_context, run) => {
      const result = queue.then(async () => {
        const draft = structuredClone(state)
        const receipt = await run({
          findReceipt: (key) => draft.receipts.get(key),
          saveReceipt: (saved) => void draft.receipts.set(saved.checkoutKey, saved),
          owns: (id) => draft.inventory.has(id),
          takeStock: (id, quantity) => {
            const left = draft.stock.get(id)
            if (left === undefined) return true
            if (left < quantity) return false
            draft.stock.set(id, left - quantity)
            return true
          },
          debit: (amount) => {
            if (draft.money < amount) return false
            draft.money -= amount
            draft.debits.push(amount)
            return true
          },
          grant: (id, quantity) => void draft.inventory.set(id, (draft.inventory.get(id) ?? 0) + quantity),
        })
        state = draft
        return receipt
      })
      queue = result.catch(() => undefined)
      return result
    },
  })

  return {
    checkout,
    get state(): Readonly<MemoryState> {
      return state
    },
  }
}
