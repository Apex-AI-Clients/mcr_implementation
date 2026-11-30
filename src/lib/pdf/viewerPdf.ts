import { itemBox, type TextBox } from './locateLine'

/**
 * Browser only. Loads a stored PDF for the source viewer (components/ui/SourceViewer.tsx):
 * a short signed link from our own route, the bytes from storage, then the pdf.js that
 * unpdf ships (its serverless build, no worker), imported only when a viewer opens.
 * Nothing leaves the browser; nothing is cached beyond the open page.
 */

export type PdfLoadFailure = 'link' | 'fetch' | 'parse'

export class PdfLoadError extends Error {
  constructor(readonly reason: PdfLoadFailure) {
    super(reason === 'link' ? 'No link to the PDF' : reason === 'fetch' ? 'The PDF could not be downloaded' : 'The PDF could not be opened')
    this.name = 'PdfLoadError'
  }
}

export interface ViewerPage {
  number: number
  /** Size at scale 1, in CSS pixels. */
  width: number
  height: number
  /** The page's text items, boxes at scale 1 (origin top-left). Empty on a scanned page. */
  items: TextBox[]
  /** Draws the page on the canvas at this zoom (sharp on high-density screens). */
  render(canvas: HTMLCanvasElement, scale: number): Promise<void>
}

export interface ViewerPdf {
  numPages: number
  page(n: number): Promise<ViewerPage>
  destroy(): void
}

type PdfProxy = Awaited<ReturnType<(typeof import('unpdf'))['getDocumentProxy']>>

export async function loadViewerPdf(documentId: string, signal?: AbortSignal): Promise<ViewerPdf> {
  let url: string
  try {
    const res = await fetch(`/api/admin/documents/${encodeURIComponent(documentId)}/download?mode=view`, { signal })
    if (!res.ok) throw new Error(String(res.status))
    url = ((await res.json()) as { url?: string }).url ?? ''
    if (!url) throw new Error('no url')
  } catch (err) {
    if (signal?.aborted) throw err
    throw new PdfLoadError('link')
  }

  let bytes: ArrayBuffer
  try {
    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(String(res.status))
    bytes = await res.arrayBuffer()
  } catch (err) {
    if (signal?.aborted) throw err
    // Blocked (an extension, a network rule) or expired.
    throw new PdfLoadError('fetch')
  }

  let pdf: PdfProxy
  try {
    const { getDocumentProxy } = await import('unpdf')
    pdf = await getDocumentProxy(new Uint8Array(bytes), { enableXfa: false, verbosity: 0 })
  } catch {
    throw new PdfLoadError('parse')
  }

  const pages = new Map<number, Promise<ViewerPage>>()
  const load = async (n: number): Promise<ViewerPage> => {
    const page = await pdf.getPage(n)
    const viewport = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const items: TextBox[] = []
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      items.push({ str: item.str, ...itemBox(item.transform as number[], item.width, viewport.transform as number[]) })
    }
    let task: { cancel(): void; promise: Promise<void> } | null = null
    return {
      number: n,
      width: viewport.width,
      height: viewport.height,
      items,
      async render(canvas, scale) {
        task?.cancel()
        const ratio = Math.min(window.devicePixelRatio || 1, 2)
        const v = page.getViewport({ scale: scale * ratio })
        canvas.width = Math.floor(v.width)
        canvas.height = Math.floor(v.height)
        task = page.render({ canvas, viewport: v })
        try {
          await task.promise
        } catch (err) {
          // A newer render replaced this one.
          if ((err as Error)?.name !== 'RenderingCancelledException') throw err
        }
      },
    }
  }
  return {
    numPages: pdf.numPages,
    page(n) {
      if (!pages.has(n)) pages.set(n, load(n))
      return pages.get(n)!
    },
    destroy() {
      void pdf.loadingTask.destroy()
    },
  }
}
