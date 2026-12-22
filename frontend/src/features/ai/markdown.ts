/**
 * Turns the names and numbers an answer uses into things the page can draw: [[t1]] is an item, [1] a source,
 * and lines that hold only an item become rows. Works on the parsed Markdown, so code stays as written.
 */
interface Node {
  type: string
  value?: string
  ordered?: boolean | null
  children?: Node[]
  data?: { hName: string; hProperties: Record<string, string> }
}

const NAMES = /\[\[([tnbwjd]\d{1,5})\]\]|\[(\d{1,2})\]/g

const drawn = (hName: string, property: string, value: string): Node => ({ type: 'dockn', data: { hName, hProperties: { [property]: value } }, children: [] })

function split(text: string): Node[] {
  const out: Node[] = []
  let from = 0
  for (const match of text.matchAll(NAMES)) {
    // Models put a space before a source number. The number belongs to the word before it.
    const before = match[2] ? text.slice(from, match.index).replace(/[ \t]+$/, '') : text.slice(from, match.index)
    if (before) out.push({ type: 'text', value: before })
    out.push(match[1] ? drawn('span', 'dataItem', match[1]) : drawn('sup', 'dataSource', match[2]))
    from = match.index + match[0].length
  }
  if (from < text.length) out.push({ type: 'text', value: text.slice(from) })
  return out
}

const itemOf = (node: Node) => node.data?.hProperties.dataItem

/** The item a line consists of, if it holds nothing else. */
function onlyItem(line: Node[]): string | undefined {
  const real = line.filter((n) => n.type !== 'text' || n.value?.trim())
  return real.length === 1 ? itemOf(real[0]) : undefined
}

const rows = (names: string[]) => drawn('ul', 'dataRows', names.join(' '))

/** A paragraph with its item lines taken out as rows. */
function paragraph(node: Node): Node[] {
  const lines: { nodes: Node[]; end?: Node }[] = [{ nodes: [] }]
  for (const child of node.children ?? []) {
    if (child.type === 'break') {
      lines[lines.length - 1].end = child
      lines.push({ nodes: [] })
    } else if (child.type === 'text' && child.value?.includes('\n')) {
      child.value.split('\n').forEach((value, i) => {
        if (i > 0) {
          lines[lines.length - 1].end = { type: 'text', value: '\n' }
          lines.push({ nodes: [] })
        }
        if (value) lines[lines.length - 1].nodes.push({ type: 'text', value })
      })
    } else {
      lines[lines.length - 1].nodes.push(child)
    }
  }
  if (!lines.some((l) => onlyItem(l.nodes))) return [node]
  const out: Node[] = []
  let words: Node[] = []
  let names: string[] = []
  const endWords = () => {
    if (words.some((n) => n.type !== 'text' || n.value?.trim())) out.push({ ...node, children: words })
    words = []
  }
  const endRows = () => {
    if (names.length) out.push(rows(names))
    names = []
  }
  for (const { nodes, end } of lines) {
    const name = onlyItem(nodes)
    if (name) {
      endWords()
      names.push(name)
    } else if (nodes.length) {
      endRows()
      words.push(...nodes, ...(end ? [end] : []))
    }
  }
  endWords()
  endRows()
  return out
}

function list(node: Node): Node {
  if (node.ordered) return node
  const names = (node.children ?? []).map((item) => (item.children?.length === 1 && item.children[0].type === 'paragraph' ? onlyItem(item.children[0].children ?? []) : undefined))
  return names.length && names.every((n) => n !== undefined) ? rows(names as string[]) : node
}

function walk(node: Node) {
  // A link inside a link can't work.
  if (!node.children || node.type === 'link' || node.type === 'linkReference') return
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return split(child.value ?? '')
    walk(child)
    if (child.type === 'list') return [list(child)]
    // Inside a list item the paragraph stays whole: the list decides.
    if (child.type === 'paragraph' && node.type !== 'listItem') return paragraph(child)
    return [child]
  })
}

export function remarkDockn() {
  return (tree: unknown) => walk(tree as Node)
}

const HALF_NAME = /\[\[?[a-z]?\d*\]?$/
/** A last line that is only a list mark or an item so far. It may become a row or a sentence. */
const OPEN_LINE = /(^|\n)[ \t]*(?:(?:[-*+>]|\d{1,2}[.)]|#{1,6})[ \t]*)?(?:\[\[[a-z]\d+\]\][ \t]*)?$/

/** Text that is still arriving, without an ending that would change its looks a moment later. */
export function settled(text: string): string {
  return text.replace(HALF_NAME, '').replace(OPEN_LINE, '')
}
