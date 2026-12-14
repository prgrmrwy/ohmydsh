import type { ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'

const STATUS_TEXT: Record<number, string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 502: 'Bad Gateway', 503: 'Service Unavailable' }

/** Plain-text error response; never reveals upstream details beyond what the caller passes. */
export function sendError(res: ServerResponse, status: number, body = STATUS_TEXT[status] ?? 'Error'): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

/** Write a minimal HTTP status line and close; never leaves the socket open. */
export function closeWithStatus(socket: Duplex, status: number): void {
  try {
    socket.end(`HTTP/1.1 ${String(status)} ${STATUS_TEXT[status] ?? 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    // socket already gone
  }
  // end() flushes then half-closes; the timer guarantees a peer that never closes cannot hold the socket.
  setTimeout(() => socket.destroy(), 1000).unref()
}
