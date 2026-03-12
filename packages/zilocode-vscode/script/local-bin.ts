#!/usr/bin/env bun
import { $ } from "bun"
import { basename, dirname, join, relative } from "node:path"
import { chmodSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"

const forceRebuild = process.argv.includes("--force")

const extensionDir = join(import.meta.dir, "..")
const packagesDir = join(extensionDir, "..")
const opencodeDir = join(packagesDir, "opencode")

const binName = process.platform === "win32" ? "kilo.exe" : "kilo"
const targetBinDir = join(extensionDir, "bin")
const targetBinPath = join(targetBinDir, binName)

function log(message: string): void {
  console.log(`[local-bin] ${message}`)
}

function platformTag(): string {
  const os = process.platform === "win32" ? "windows" : process.platform
  return `cli-${os}-${process.arch}`
}

function findBinaryInDist(): string | null {
  const distDir = join(opencodeDir, "dist")
  try {
    readdirSync(distDir)
  } catch {
    return null
  }

  const preferred = join(distDir, "@kilocode", platformTag(), "bin", binName)
  try {
    statSync(preferred)
    return preferred
  } catch {
    // Continue with generic search.
  }

  const queue = [distDir]
  while (queue.length > 0) {
    const current = queue.pop()
    if (!current) {
      continue
    }

    let entries: ReturnType<typeof readdirSync>
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        queue.push(fullPath)
        continue
      }

      if (!entry.isFile()) {
        continue
      }

      if ((entry.name === "kilo" || entry.name === "kilo.exe") && basename(dirname(fullPath)) === "bin") {
        return fullPath
      }
    }
  }

  return null
}

function writeDevShim(targetPath: string, bunBin: string): void {
  if (process.platform === "win32") {
    writeFileSync(
      targetPath,
      [
        "@echo off",
        "set SCRIPT_DIR=%~dp0",
        "set OPENCODE_ROOT=%SCRIPT_DIR%..\\..\\opencode",
        'if "%XDG_DATA_HOME%"=="" set XDG_DATA_HOME=%SCRIPT_DIR%..\\.zilocode-data',
        `set BUN_BIN=${bunBin}`,
        'if not exist "%BUN_BIN%" set BUN_BIN=bun',
        '"%BUN_BIN%" run --cwd "%OPENCODE_ROOT%" --conditions=browser src/index.ts %*',
      ].join("\r\n"),
      "utf8",
    )
    return
  }

  writeFileSync(
    targetPath,
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"',
      'OPENCODE_ROOT="$(cd -- "${SCRIPT_DIR}/../../opencode" && pwd)"',
      'export XDG_DATA_HOME="${XDG_DATA_HOME:-${SCRIPT_DIR}/../.zilocode-data}"',
      'mkdir -p "${XDG_DATA_HOME}"',
      `BUN_BIN=${JSON.stringify(bunBin)}`,
      'if [ ! -x "${BUN_BIN}" ]; then',
      '  BUN_BIN="$(command -v bun || true)"',
      "fi",
      'if [ -z "${BUN_BIN}" ]; then',
      '  echo "[local-bin] bun executable not found. Please install bun or regenerate bin/kilo." >&2',
      "  exit 1",
      "fi",
      'exec "${BUN_BIN}" run --cwd "${OPENCODE_ROOT}" --conditions=browser src/index.ts "$@"',
      "",
    ].join("\n"),
    "utf8",
  )
}

async function ensureBinary(): Promise<string | null> {
  const found = findBinaryInDist()
  if (found) {
    return found
  }

  log("No prebuilt opencode binary found, running `bun run build --single` in packages/opencode.")
  try {
    await $`bun run build --single`.cwd(opencodeDir)
  } catch (error) {
    log(`Build failed (${String(error)}), will generate a dev shim launcher.`)
    return null
  }

  const built = findBinaryInDist()
  if (!built) {
    log(`No binary found in ${join(opencodeDir, "dist")}, will generate a dev shim launcher.`)
    return null
  }

  return built
}

async function main(): Promise<void> {
  const targetFile = Bun.file(targetBinPath)
  if ((await targetFile.exists()) && !forceRebuild) {
    log(`CLI binary already exists at ${relative(extensionDir, targetBinPath)}. Use --force to rebuild.`)
    return
  }

  if ((await targetFile.exists()) && forceRebuild) {
    rmSync(targetBinPath)
  }

  await $`mkdir -p ${targetBinDir}`
  const bunBin = process.execPath
  const source = await ensureBinary()
  if (source) {
    await $`cp ${source} ${targetBinPath}`
    chmodSync(targetBinPath, 0o755)
    log(`Copied ${relative(packagesDir, source)} -> ${relative(extensionDir, targetBinPath)}`)
    return
  }

  writeDevShim(targetBinPath, bunBin)
  chmodSync(targetBinPath, 0o755)
  log(`Created dev shim launcher at ${relative(extensionDir, targetBinPath)}.`)
}

main().catch((error) => {
  console.error(`[local-bin] ERROR: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
