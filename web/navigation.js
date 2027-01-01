import { Vector3 } from 'three'

// Static maps fit inside +/-26 m. Keep a blocked border for neighbour offsets.
// Callers share this grid and synchronous search workspace for the entire match.
export function createNavigation(walkable, height, extent = 27) {
  const half = Math.ceil(extent * 2) + 1
  const width = 2 * half + 1
  const size = width * width
  const points = new Array(size)
  const links = new Uint8Array(size)
  const edge = new Uint8Array(size)
  const offsets = [1, -1, width, -width, width + 1, width - 1, 1 - width, -width - 1]
  function index(x, z) {
    return (Math.round(z * 2) + half) * width + Math.round(x * 2) + half
  }
  for (let j = 1; j < width - 1; j++)
    for (let i = 1; i < width - 1; i++) {
      const x = (i - half) / 2,
        z = (j - half) / 2
      if (walkable(x, z)) points[j * width + i] = new Vector3(x, height(x, z), z)
    }
  // Check both possible axis orders, including the first step off the grid.
  function clear(a, b, limit = Infinity) {
    const distance = Math.hypot(b.x - a.x, b.z - a.z)
    const fraction = Math.min(1, limit / (distance || 1))
    const n = Math.max(1, Math.ceil((distance * fraction) / 0.16))
    let x = a.x,
      z = a.z
    for (let i = 1; i <= n; i++) {
      const nx = a.x + ((b.x - a.x) * i * fraction) / n,
        nz = a.z + ((b.z - a.z) * i * fraction) / n
      if (!walkable(nx, z) || !walkable(x, nz) || !walkable(nx, nz)) return false
      x = nx
      z = nz
    }
    return true
  }
  for (let id = 0; id < size; id++) {
    const p = points[id]
    if (!p) continue
    for (let d = 0; d < 8; d++) {
      const q = points[id + offsets[d]]
      if (
        q &&
        (d < 4 || (points[id + offsets[d % 2]] && points[id + offsets[d < 6 ? 2 : 3]])) &&
        clear(p, q)
      )
        links[id] |= 1 << d
    }
    edge[id] = links[id] !== 255
  }
  function nearest(p) {
    const base = index(p.x, p.z)
    let best = -1,
      min = Infinity
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const id = base + j * width + i,
          q = points[id]
        if (!q) continue
        const dist = q.distanceToSquared(p)
        if (dist < min && clear(p, q)) {
          best = id
          min = dist
        }
      }
    return best
  }

  const heap = new Int32Array(size + 1),
    slot = new Int32Array(size)
  const parent = new Int32Array(size),
    cost = new Float64Array(size),
    priority = new Float64Array(size)
  let count = 0
  function put(i, id) {
    heap[i] = id
    slot[id] = i
  }
  function push(id, f) {
    priority[id] = f
    let i = slot[id] || ++count
    while (i > 1 && priority[heap[i >> 1]] > f) {
      put(i, heap[i >> 1])
      i >>= 1
    }
    put(i, id)
  }
  function pop() {
    const result = heap[1],
      tail = heap[count--]
    slot[result] = -1
    if (count) {
      let i = 1
      while (i * 2 <= count) {
        let child = i * 2
        if (child < count && priority[heap[child + 1]] < priority[heap[child]]) child++
        if (priority[tail] <= priority[heap[child]]) break
        put(i, heap[child])
        i = child
      }
      put(i, tail)
    }
    return result
  }
  function path(id, origin) {
    const route = []
    for (; id >= 0; id = parent[id]) route.push(points[id])
    route.reverse()
    // Limit smoothing work and keep the chosen final position.
    const smooth = []
    let from = origin
    for (let i = 0; i < route.length; i++) {
      let j = Math.min(i + 5, route.length - 1)
      while (j > i && !clear(from, route[j])) j--
      from = route[j]
      if (from.distanceToSquared(origin) > 0.0001) smooth.push(from)
      i = j
    }
    return smooth
  }
  // A* for pursuit. For cover use Dijkstra so candidate distances include detours.
  function search(origin, target, evaluate) {
    const start = nearest(origin),
      goal = target ? nearest(target) : -1
    if (start < 0 || (target && goal < 0)) return []
    slot.fill(0)
    count = 0
    cost[start] = 0
    parent[start] = -1
    push(start, 0)
    let best = -1,
      score = -Infinity,
      checked = 0
    const limit = target ? 1800 : 550
    for (let n = 0; count && n < limit; n++) {
      const id = pop(),
        p = points[id]
      if (target) {
        if (id === goal) return path(id, origin)
      } else {
        if (cost[id] > 7.5) break
        if (id !== start && (edge[id] || cost[id] <= 1.1)) {
          const rank = evaluate(p, cost[id], points[parent[id]])
          if (rank > score) {
            score = rank
            best = id
          }
          if (++checked >= 26 || score >= 95) break
        }
      }
      for (let d = 0; d < 8; d++) {
        if (!(links[id] & (1 << d))) continue
        const next = id + offsets[d]
        if (slot[next] < 0) continue
        const g = cost[id] + (d < 4 ? 0.5 : Math.SQRT1_2)
        if (slot[next] && g >= cost[next]) continue
        cost[next] = g
        parent[next] = id
        const q = points[next],
          t = points[goal]
        push(next, g + (target ? Math.hypot(q.x - t.x, q.z - t.z) : 0))
      }
    }
    return path(best >= 0 && evaluate.peek ? parent[best] : best, origin)
  }
  return { clear, approach: (a, b) => search(a, b), cover: (a, rank) => search(a, null, rank) }
}
