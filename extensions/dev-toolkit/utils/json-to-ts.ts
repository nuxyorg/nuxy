/** Infers TypeScript interfaces from a JSON value. */

interface Shape {
  /** Field name → the values seen for it, and in how many samples it appeared. */
  fields: Map<string, { values: unknown[]; seen: number }>
  samples: number
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function pascal(key: string): string {
  const name = key
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ''))
    .replace(/^[a-z]/, (c) => c.toUpperCase())
  return /^[A-Za-z]/.test(name) ? name : `T${name}`
}

/** `items` → `Item`, `addresses` → `Address`; leaves `status`, `class` alone. */
function singular(name: string): string {
  if (/ies$/.test(name) && name.length > 4) return `${name.slice(0, -3)}y`
  if (/(ss|us|is)$/.test(name)) return name
  if (/(sh|ch|x|ses)es$/.test(name)) return name.slice(0, -2)
  if (/s$/.test(name) && name.length > 2) return name.slice(0, -1)
  return name
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

class Builder {
  private used = new Set<string>()
  private queue: Array<{ name: string; objects: Record<string, unknown>[] }> = []
  private out: string[] = []

  private reserve(base: string): string {
    let name = base
    for (let i = 2; this.used.has(name); i++) name = `${base}${i}`
    this.used.add(name)
    return name
  }

  private interfaceFor(base: string, objects: Record<string, unknown>[]): string {
    const name = this.reserve(base)
    this.queue.push({ name, objects })
    return name
  }

  /** The type of `values` (all seen at one position), naming objects after `base`. */
  private typeOf(values: unknown[], base: string): string {
    const types: string[] = []
    const objects = values.filter(isObject)
    const arrays = values.filter(Array.isArray) as unknown[][]
    const add = (t: string) => {
      if (!types.includes(t)) types.push(t)
    }
    for (const v of values) {
      if (v === null) add('null')
      else if (typeof v === 'string') add('string')
      else if (typeof v === 'number') add('number')
      else if (typeof v === 'boolean') add('boolean')
    }
    if (objects.length) add(this.interfaceFor(pascal(base), objects))
    if (arrays.length) {
      const items = arrays.flat()
      if (items.length === 0) add('unknown[]')
      else {
        const inner = this.typeOf(items, singular(base))
        add(inner.includes(' | ') ? `(${inner})[]` : `${inner}[]`)
      }
    }
    return types.join(' | ') || 'unknown'
  }

  private emit(name: string, objects: Record<string, unknown>[]): void {
    const shape: Shape = { fields: new Map(), samples: objects.length }
    for (const o of objects) {
      for (const [k, v] of Object.entries(o)) {
        const f = shape.fields.get(k) ?? { values: [], seen: 0 }
        f.values.push(v)
        f.seen++
        shape.fields.set(k, f)
      }
    }
    const body = [...shape.fields].map(([k, f]) => {
      const key = IDENTIFIER.test(k) ? k : `'${k.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
      const optional = f.seen < shape.samples ? '?' : ''
      return `  ${key}${optional}: ${this.typeOf(f.values, k)}`
    })
    this.out.push([`export interface ${name} {`, ...body, '}'].join('\n'))
  }

  build(value: unknown): string {
    this.reserve('Root')
    if (Array.isArray(value)) {
      const inner = this.typeOf(value.length ? value : [], 'RootItem')
      this.out.push(
        `export type Root = ${value.length ? (inner.includes(' | ') ? `(${inner})[]` : `${inner}[]`) : 'unknown[]'}`
      )
    } else if (isObject(value)) {
      this.queue.push({ name: 'Root', objects: [value] })
    } else {
      this.out.push(`export type Root = ${this.typeOf([value], 'Root')}`)
    }
    while (this.queue.length) {
      const next = this.queue.shift()!
      this.emit(next.name, next.objects)
    }
    return this.out.join('\n\n')
  }
}

export function jsonToTs(value: unknown): string {
  return new Builder().build(value)
}
