import { readFileSync, writeFileSync } from 'node:fs'
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import { randomLcg } from 'd3-random'

const mode = process.argv[2] ?? '--check'
if (!['--check', '--write'].includes(mode)) throw new Error('请选择 --check 或 --write')

const source = new URL('../../src/genres/', import.meta.url)
const read = name => JSON.parse(readFileSync(new URL(name, source), 'utf8'))
const labels = read('labels.json').map(([name]) => name)
const relations = read('relations.json')
const random = randomLcg(310213)

// [弹力, 基础间距]。同一分支更紧密，跨分支的影响关系留出更长的连线。
const weights = new Map([
  ['分支', [0.98, 25]],
  ['融合', [0.70, 37]],
  ['影响', [0.23, 70]],
  ['关联', [0.21, 78]],
  ['场景', [0.20, 79]],
  ['地域', [0.20, 85]],
])
const neighbors = new Map(labels.map(name => [name, new Set()]))
if (neighbors.size !== labels.length) throw new Error('正式名称重复')
for (const [a, type, b] of relations) {
  if (!weights.has(type)) throw new Error('缺少关系权重 ' + type)
  if (!neighbors.has(a) || !neighbors.has(b)) throw new Error('未知风格 ' + [a, b].join(' / '))
  neighbors.get(a).add(b)
  neighbors.get(b).add(a)
}
const degree = name => neighbors.get(name).size

// 忽略边的方向来划分连通分量。保留相同大小、相同度数节点的输入顺序。
const groups = []
const seen = new Set()
for (const name of labels) {
  if (seen.has(name)) continue
  const group = new Set([name])
  for (const member of group) {
    seen.add(member)
    for (const next of neighbors.get(member)) group.add(next)
  }
  groups.push(group)
}
const [core, ...satellites] = groups.sort((a, b) => b.size - a.size)

function solve(group) {
  const nodes = [...group].sort((a, b) => degree(b) - degree(a)).map(name => ({ name }))
  const rock = nodes.find(node => node.name === 'Rock')
  if (rock) rock.fx = rock.fy = 0
  const links = relations.filter(([a]) => group.has(a)).map(([a, type, b]) => {
    const [strength, distance] = weights.get(type)
    return {
      source: a,
      target: b,
      strength: strength / Math.pow(Math.min(degree(a), degree(b)), 0.78),
      distance: distance + (Math.sqrt(degree(a)) + Math.sqrt(degree(b))) * 4.6,
    }
  })
  const spring = forceLink(links).id(n => n.name).strength(d => d.strength).distance(d => d.distance)
  const repel = forceManyBody().strength(n => -63 - 8 * Math.sqrt(degree(n.name)))
    .distanceMax(group === core ? 630 : 96)
  const collision = forceCollide(n => 8 + Math.sqrt(degree(n.name)) * 1.2).strength(0.89)
  forceSimulation(nodes).stop().randomSource(random)
    .force('links', spring)
    .force('repel', repel)
    .force('collision', collision)
    .force('x', forceX(0).strength(0.012))
    .force('y', forceY(0).strength(0.012))
    .alphaDecay(0.009).velocityDecay(0.36)
    .tick(group === core ? 760 : 180)
  return nodes
}

function bounds(nodes, key) {
  const axis = nodes.map(n => n[key])
  const min = Math.min(...axis)
  const max = Math.max(...axis)
  return { center: (max + min) / 2, span: max - min }
}

// 将主图缩放到地图坐标系，解除中心固定后仅做碰撞调整。
const points = solve(core)
const scaleX = 2400 / bounds(points, 'x').span
const scaleY = 2300 / bounds(points, 'y').span
for (const node of points) {
  node.x *= scaleX
  node.y *= scaleY
  delete node.fx
  delete node.fy
  node.vx = node.vy = 0
}
forceSimulation(points).stop().randomSource(random).velocityDecay(0.63)
  .force('collision', forceCollide(n => 7.3 + Math.sqrt(degree(n.name)) * 1.26).iterations(2))
  .tick(36)

// 用黄金角在外围试放独立分量。组内先单独布局，不添加虚构的关系。
const cx = bounds(points, 'x').center
const cy = bounds(points, 'y').center
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
let angle = 0.45
function place(group) {
  const solo = group.size === 1
  const nodes = solo ? [{ name: [...group][0], x: 0, y: 0 }] : solve(group)
  const mx = bounds(nodes, 'x').center
  const my = bounds(nodes, 'y').center
  for (const n of nodes) {
    n.x = (n.x - mx) * 0.77
    n.y = (n.y - my) * 0.77
  }
  for (let i = 0; i < 2000; i++) {
    angle += goldenAngle
    const a = angle + (random() - 0.5) * 0.28
    const r = (solo ? 0.76 + random() * 0.42 : 0.80 + random() * 0.26) + i / 9000
    const x = cx + Math.cos(a) * r * 1195
    const y = cy + Math.sin(a) * r * 1140
    const available = nodes.every(n => points.every(p => {
      const dx = p.x - n.x - x
      const dy = p.y - n.y - y
      const gap = solo ? (degree(p.name) === 0 ? 41 : 57) : 70
      return dx * dx + dy * dy > gap * gap
    }))
    if (available) {
      for (const n of nodes) points.push({ name: n.name, x: n.x + x, y: n.y + y })
      return
    }
  }
  throw new Error('未能放置分组 ' + [...group].join(', '))
}
for (const group of satellites) place(group)

const positions = points.map(({ name, x, y }) => [name, Math.round(x), Math.round(y)])
for (const [i, [name, x, y]] of positions.entries()) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('无效坐标 ' + name)
  for (let j = 0; j < i; j++) {
    const [other, px, py] = positions[j]
    if ((x - px) ** 2 + (y - py) ** 2 < 64) throw new Error('坐标过近 ' + name + ' / ' + other)
  }
}
const lines = positions.map(([name, x, y]) => '  ' + JSON.stringify(name) + ':[' + x + ',' + y + ']')
const output = '{\n' + lines.join(',\n') + '\n}\n'
const file = new URL('positions.json', source)
if (mode === '--check') {
  if (readFileSync(file, 'utf8') !== output) throw new Error('坐标不一致，请核对输入和 Node.js 版本')
  console.log('坐标与现有文件完全一致，共 ' + positions.length + ' 个风格')
} else {
  writeFileSync(file, output)
  console.log('已生成 positions.json，共 ' + positions.length + ' 个风格')
}
