import * as THREE from 'three'
import { lineTotal, Shop, type ItemId, type ShopItem } from '../src/index.ts'
import type { Receipt } from '../src/server.ts'
import { createMemoryServer } from './memory-server.ts'

const PICK_DISTANCE = 4.2
const CASHIER_DISTANCE = 2.8
const WALK_SPEED = 4

interface Good extends ShopItem {
  use: string
  geometry: THREE.BufferGeometry
  color: number
}

const goods: Good[] = [
  { id: 'bread', name: 'Bread', price: 4, use: 'Food', geometry: new THREE.CapsuleGeometry(0.14, 0.3).rotateZ(Math.PI / 2), color: 0xd9a35b },
  { id: 'juice', name: 'Juice', price: 3, use: 'Drink', geometry: new THREE.CylinderGeometry(0.12, 0.12, 0.45), color: 0xff8a3d },
  { id: 'cake', name: 'Cake', price: 12, use: 'Food, 3 left', geometry: new THREE.CylinderGeometry(0.24, 0.24, 0.2), color: 0xff9ec4 },
  { id: 'hat', name: 'Hat', price: 60, max: 1, use: 'Clothing, one per player', geometry: new THREE.ConeGeometry(0.24, 0.4), color: 0x7a6cff },
]

const server = createMemoryServer(
  {
    corner: [
      { id: 'bread', price: 4 },
      { id: 'juice', price: 3 },
      { id: 'cake', price: 12 },
      { id: 'hat', price: 60, unique: true },
    ],
  },
  50,
  [['cake', 3]],
)

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const loseAnswer = element<HTMLInputElement>('lose')

const shop = new Shop<Good, Receipt>({
  id: 'corner',
  name: 'Corner shop',
  items: goods,
  pay: async (order) => {
    const receipt = await server.checkout('player', JSON.parse(JSON.stringify(order)))
    if (loseAnswer.checked) {
      loseAnswer.checked = false
      throw new Error('The answer was lost. Pay again: the same key charges once.')
    }
    return receipt
  },
})

const scene = new THREE.Scene()
scene.background = new THREE.Color(0xbfd9ee)
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60)
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
document.body.prepend(renderer.domElement)
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2))
const sun = new THREE.DirectionalLight(0xffffff, 2)
sun.position.set(3, 8, 5)
scene.add(sun)

function solid(geometry: THREE.BufferGeometry, color: number, x: number, y: number, z: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }))
  mesh.position.set(x, y, z)
  scene.add(mesh)
  return mesh
}

solid(new THREE.BoxGeometry(12, 0.1, 9), 0xe8dcc6, 0, -0.05, 0)
solid(new THREE.BoxGeometry(12, 3, 0.2), 0xf5efe2, 0, 1.5, -4.4)
for (const y of [0.6, 1.4]) solid(new THREE.BoxGeometry(5, 0.08, 0.7), 0x8a5a3a, -2.5, y, -3.8)
solid(new THREE.BoxGeometry(2.4, 1, 0.8), 0x5b7f6b, 3.5, 0.5, -1.6)
const cashier = solid(new THREE.CapsuleGeometry(0.35, 1), 0x2f9bff, 3.5, 0.85, -2.7)
solid(new THREE.SphereGeometry(0.28), 0xf0c8a0, 3.5, 1.85, -2.7)
const player = solid(new THREE.CapsuleGeometry(0.3, 0.9), 0xff6b81, 0, 0.75, 1.5)

const shelfItems = goods.flatMap((good, column) =>
  [0.6, 1.4].map((shelf) => {
    good.geometry.computeBoundingBox()
    const mesh = solid(good.geometry, good.color, -4.3 + column * 1.2, shelf + 0.04 - good.geometry.boundingBox!.min.y, -3.8)
    mesh.userData.itemId = good.id
    return mesh
  }),
)
const shelfMesh = (itemId: ItemId) => shelfItems.find((mesh) => mesh.userData.itemId === itemId)!

interface Flight {
  mesh: THREE.Mesh
  from: THREE.Vector3
  to: () => THREE.Vector3
  progress: number
  keep: boolean
}

const flights: Flight[] = []
let onCounter: THREE.Mesh[] = []

function fly(itemId: ItemId, from: THREE.Vector3, to: () => THREE.Vector3, keep: boolean): THREE.Mesh {
  const source = shelfMesh(itemId)
  const mesh = solid(source.geometry, shop.item(itemId).color, from.x, from.y, from.z)
  flights.push({ mesh, from: from.clone(), to, progress: 0, keep })
  return mesh
}

function counterSpot(mesh: THREE.Mesh): THREE.Vector3 {
  const slot = onCounter.indexOf(mesh)
  return new THREE.Vector3(2.6 + (slot % 6) * 0.36, 1.2 + Math.floor(slot / 6) * 0.3, -1.6)
}

function takeBackRemovedItems(): void {
  const kept = new Map<ItemId, number>()
  onCounter = onCounter.filter((mesh) => {
    const id = mesh.userData.itemId as ItemId
    const rank = (kept.get(id) ?? 0) + 1
    kept.set(id, rank)
    const placed = shop.lines.find((line) => line.item.id === id)?.placed ?? 0
    if (rank <= placed) return true
    scene.remove(mesh)
    return false
  })
}

let message = ''
function say(text: string): void {
  message = text
  render()
}

shop.on('item-picked', ({ item, quantity }) => {
  fly(item.id, shelfMesh(item.id).position, () => player.position, false)
  say(`${item.name} added (${quantity} in your cart).`)
})
shop.on('item-placed', ({ item, quantity }) => {
  for (let i = 0; i < quantity; i++) {
    const mesh = fly(item.id, player.position, () => counterSpot(mesh), true)
    mesh.userData.itemId = item.id
    onCounter.push(mesh)
  }
})
shop.on('paid', ({ receipt }) => {
  say(`Paid ${receipt.total}. The items are in your inventory.`)
})
shop.on('payment-failed', ({ error }) => say(error instanceof Error ? error.message : String(error)))
shop.on('change', () => {
  takeBackRemovedItems()
  render()
})

let cartOpen = false
let atCashier = false
let aimed: Good | null = null

function button(label: string, title: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const node = document.createElement('button')
  node.textContent = label
  node.ariaLabel = title
  node.disabled = disabled
  node.onclick = onClick
  return node
}

function text(content: string): HTMLSpanElement {
  const node = document.createElement('span')
  node.textContent = content
  return node
}

function render(): void {
  element('money').textContent = String(server.state.money)
  element('debits').textContent = server.state.debits.join(' + ') || '0'
  element('inventory').replaceChildren(
    ...[...server.state.inventory].map(([id, quantity]) => {
      const row = document.createElement('li')
      row.textContent = `${shop.item(id).name} × ${quantity}`
      return row
    }),
  )
  element('message').textContent = message
  element('message').hidden = message === ''

  element('cart').hidden = !cartOpen
  element('lines').replaceChildren(
    text(shop.count === 0 ? 'Your cart is empty. Click an item to add it.' : `${shop.name} · total ${shop.total}`),
    ...shop.lines.map((line) => {
      const row = document.createElement('div')
      row.className = 'line'
      const { id, name } = line.item
      row.append(
        text(name),
        button('−', `One less ${name}`, () => shop.setQuantity(id, line.quantity - 1)),
        text(String(line.quantity)),
        button('+', `One more ${name}`, () => shop.setQuantity(id, line.quantity + 1), line.item.max === line.quantity),
        text(String(lineTotal(line))),
        button('×', `Remove ${name}`, () => shop.remove(id)),
      )
      return row
    }),
  )
  const pay = element<HTMLButtonElement>('pay')
  pay.disabled = !atCashier || shop.count === 0 || shop.paying
  pay.textContent = shop.paying ? 'Paying…' : atCashier ? `Pay ${shop.total} here` : 'Walk to the cashier to pay'

  element('card').hidden = aimed === null
  if (aimed) {
    const name = document.createElement('b')
    name.textContent = aimed.name
    const inCart = shop.quantityOf(aimed.id)
    element('card').replaceChildren(name, document.createElement('br'), text(`${aimed.use} · ${aimed.price} coins`), document.createElement('br'), text(inCart === 0 ? 'Click to add to cart' : inCart === aimed.max ? `${inCart} in cart · that is the most you can take` : `${inCart} in cart · click to add one more`))
  }
}

element('pay').onclick = () => {
  shop.placeOnCounter()
  void shop.pay()
}

const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2(2, 2)

function aim(): void {
  raycaster.setFromCamera(pointer, camera)
  const hit = raycaster.intersectObjects(shelfItems)[0]
  const near = hit && Math.hypot(hit.object.position.x - player.position.x, hit.object.position.z - player.position.z) <= PICK_DISTANCE
  const next = near ? shop.item(hit.object.userData.itemId as ItemId) : null
  if (next === aimed) return
  aimed = next
  for (const mesh of shelfItems) mesh.material.emissive.set(mesh.userData.itemId === aimed?.id ? 0x3a3a2a : 0x000000)
  render()
}

renderer.domElement.addEventListener('pointermove', (event) => {
  pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2)
})
renderer.domElement.addEventListener('pointerleave', () => pointer.set(2, 2))
renderer.domElement.addEventListener('click', (event) => {
  pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2)
  aim()
  if (!aimed) return
  const result = shop.pick(aimed.id)
  if (!result.ok) say(result.reason === 'line-full' ? `You cannot take more ${aimed.name}.` : 'Your cart is full.')
})

const keys = new Set<string>()
addEventListener('keydown', (event) => {
  keys.add(event.code)
  if (event.repeat) return
  if (event.code === 'KeyU') cartOpen = !cartOpen
  else if (event.code === 'Escape') cartOpen = false
  else if (event.code === 'KeyE' && atCashier) {
    cartOpen = true
    shop.placeOnCounter()
  } else return
  render()
})
addEventListener('keyup', (event) => keys.delete(event.code))
addEventListener('blur', () => keys.clear())

function walk(delta: number): void {
  const held = (...codes: string[]) => (codes.some((code) => keys.has(code)) ? 1 : 0)
  const step = new THREE.Vector2(held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'), held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp'))
  step.normalize().multiplyScalar(WALK_SPEED * delta)
  player.position.x = THREE.MathUtils.clamp(player.position.x + step.x, -5.5, 5.5)
  player.position.z = THREE.MathUtils.clamp(player.position.z + step.y, player.position.x > 1.9 ? -0.8 : -3, 4)
  const near = Math.hypot(player.position.x - cashier.position.x, player.position.z - cashier.position.z) <= CASHIER_DISTANCE
  if (near === atCashier) return
  atCashier = near
  render()
}

function animate(delta: number): void {
  for (const mesh of onCounter) mesh.position.copy(counterSpot(mesh))
  for (const flight of [...flights]) {
    flight.progress = Math.min(1, flight.progress + delta * 2.5)
    flight.mesh.position.lerpVectors(flight.from, flight.to(), flight.progress)
    flight.mesh.position.y += Math.sin(flight.progress * Math.PI) * 0.6
    if (flight.progress < 1) continue
    flights.splice(flights.indexOf(flight), 1)
    if (!flight.keep) scene.remove(flight.mesh)
  }
}

function resize(): void {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()
render()

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const delta = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.1)
  last = now
  walk(delta)
  animate(delta)
  camera.position.set(player.position.x * 0.5, 4.2, player.position.z * 0.4 + 6.2)
  camera.lookAt(player.position.x * 0.5, 0.9, -1.8)
  aim()
  renderer.render(scene, camera)
})
