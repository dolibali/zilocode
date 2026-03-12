export function buildCspString(cspSource: string, nonce: string, port?: number): string {
  const connectSources = [cspSource, "https:", "http:", "ws:", "wss:"]
  if (typeof port === "number") {
    connectSources.push(`http://127.0.0.1:${port}`)
  }

  return [
    "default-src 'none'",
    `img-src ${cspSource} https: data:`,
    `font-src ${cspSource}`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `connect-src ${connectSources.join(" ")}`,
  ].join("; ")
}
