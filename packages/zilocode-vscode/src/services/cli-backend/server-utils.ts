export function parseServerPort(output: string): number | null {
  const match = output.match(/listening on http:\/\/[\w.:\-]+:(\d+)/)
  if (!match) {
    return null
  }

  const port = Number.parseInt(match[1], 10)
  return Number.isFinite(port) ? port : null
}
