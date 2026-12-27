/**
 * Small full-text search over the help pages a chat assistant reads. No index:
 * the pages are few and small. Ported from athena-lab (`src/core/docs/search.ts`).
 */

export interface Guide {
  id: string
  title: string
  /** Markdown. */
  text: string
}

export interface DocHit {
  page: string
  title: string
  /** The heading the match sits under, or the page title. */
  section: string
  text: string
  score: number
}

/** A page cut at its headings, each piece with the heading it sits under. */
export function sections(page: Guide): { heading: string; text: string }[] {
  const out: { heading: string; text: string }[] = []
  let heading = page.title
  let lines: string[] = []
  let inCode = false
  const flush = () => {
    const text = lines.join('\n').trim()
    if (text) out.push({ heading, text })
    lines = []
  }
  for (const line of page.text.split('\n')) {
    if (line.startsWith('```')) inCode = !inCode
    const h = !inCode && /^#{1,4}\s+(.+)$/.exec(line)
    if (h) {
      flush()
      heading = h[1].trim()
    } else lines.push(line)
  }
  flush()
  return out
}

const STOP = new Set(
  ('the a an and or of to in is it how do i what does can my for on with why when ' +
    'be are this that where which there get me you at if not from').split(' '),
)

/** Rough English stem, so "recordings" finds "recording" and "saved" finds "save". */
function stem(t: string): string {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3)
  if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -1).replace(/e$/, '')
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2)
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1)
  return t
}

function terms(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(stem)
}

/** Best matching sections for a question, most relevant first. */
export function searchDocs(pages: Guide[], query: string, limit = 6): DocHit[] {
  const qs = terms(query)
  if (!qs.length) return []
  const hits: DocHit[] = []
  for (const p of pages) {
    const titleText = p.title.toLowerCase()
    for (const s of sections(p)) {
      const head = s.heading.toLowerCase()
      const body = s.text.toLowerCase()
      let score = 0
      let matched = 0
      for (const t of qs) {
        const inBody = body.split(t).length - 1
        const here = (head.includes(t) ? 4 : 0) + (titleText.includes(t) ? 2 : 0) + Math.min(inBody, 5)
        if (here > 0) matched++
        score += here
      }
      if (!score) continue
      score *= matched / qs.length; // sections matching more of the words win
      hits.push({ page: p.id, title: p.title, section: s.heading, text: s.text, score: Math.round(score * 100) / 100 })
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
