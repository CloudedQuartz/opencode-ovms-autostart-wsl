import type { Hooks, PluginInput, PluginOptions } from "@opencode-ai/plugin"
import type { Event } from "@opencode-ai/sdk"
import { spawn, execSync } from "child_process"
import { readFileSync, writeFileSync, existsSync } from "fs"

const DEBUG = process.env.OVMS_PLUGIN_DEBUG === "1"
const log = (...args: any[]) => DEBUG && console.log("[ovms-plugin]", ...args)

const CMD = "/mnt/c/Windows/System32/cmd.exe"
const STATE_FILE = "/tmp/ovms-plugin.json"
const LOCK_FILE = "/tmp/ovms-plugin.lock"
const PROXY_PID_FILE = "/tmp/ovms-proxy.pid"

const OVMS = {
  dir: "C:\\Users\\ayanp\\LocalDocuments\\ovms",
  config: "models\\config.json",
  port: 8092,
  restPort: 8093,
  host: "localhost", // Fallback only - dynamic detection via getWindowsHostIP() is used
}

type State = { count: number; pid: number | null; spawned: boolean; host?: string }

function readState(): State {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"))
  } catch {
    return { count: 0, pid: null, spawned: false }
  }
}

function writeState(state: State) {
  writeFileSync(STATE_FILE, JSON.stringify(state))
}

// Use flock command for proper cross-process locking
function withLock<T>(fn: () => T): T {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      execSync(`flock -x -w 2 ${LOCK_FILE} true`, { stdio: "ignore" })
      const result = fn()
      execSync(`flock -u ${LOCK_FILE} true`, { stdio: "ignore" })
      return result
    } catch {
      const start = Date.now()
      while (Date.now() - start < 100) {}
    }
  }
  throw new Error("Failed to acquire lock after 10 attempts")
}

async function isReady(): Promise<boolean> {
  try {
    // Always check via localhost proxy
    const res = await fetch(`http://localhost:${OVMS.restPort}/v3/models`, { signal: AbortSignal.timeout(1000) })
    return res.ok
  } catch {
    return false
  }
}

async function waitReady(timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isReady()) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error("OVMS did not become ready in time")
}

function isProcessRunning(pid: number): boolean {
  try {
    execSync(`${CMD} /c "tasklist /FI "PID eq ${pid}" 2>NUL | findstr ${pid}"`, { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

function getOvmsPid(): number | null {
  try {
    // Get PID of ovms.exe from tasklist
    const output = execSync(`${CMD} /c "tasklist /FI "IMAGENAME eq ovms.exe" /FO CSV /NH"`, { encoding: "utf8" })
    // Parse CSV: "ovms.exe","12345","Console","1","123456 K"
    const match = output.match(/"ovms\.exe","(\d+)"/)
    if (match) {
      return parseInt(match[1], 10)
    }
    return null
  } catch {
    return null
  }
}

function getWindowsHostIP(): string {
  try {
    // Get default gateway (typically the Windows host in WSL2)
    const output = execSync("ip route show | grep default | awk '{print $3}'", { encoding: "utf8", stdio: "ignore" }).trim()
    if (output) {
      log("[ovms-plugin] detected Windows host IP:", output)
      return output
    }
  } catch (e) {
    log("[ovms-plugin] failed to detect Windows host IP:", e)
  }
  // Fallback to hardcoded value
  return OVMS.host
}

function isProxyRunning(): boolean {
  try {
    if (!existsSync(PROXY_PID_FILE)) return false
    const pid = parseInt(readFileSync(PROXY_PID_FILE, "utf8").trim(), 10)
    if (!pid) return false
    execSync(`test -d /proc/${pid}`, { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

function startProxy(windowsHostIP: string): void {
  log("[ovms-plugin] starting proxy on localhost:8093 ->", windowsHostIP + ":8093")
  
  // Create proxy script inline
  const proxyScript = `
const net = require("net");
const targetHost = "${windowsHostIP}";
const targetPort = ${OVMS.restPort};
const localPort = ${OVMS.restPort};

const server = net.createServer((localSocket) => {
  const remoteSocket = net.createConnection({ host: targetHost, port: targetPort });
  
  localSocket.pipe(remoteSocket);
  remoteSocket.pipe(localSocket);
  
  localSocket.on("error", () => { remoteSocket.destroy(); });
  remoteSocket.on("error", () => { localSocket.destroy(); });
  localSocket.on("end", () => { remoteSocket.end(); });
  remoteSocket.on("end", () => { localSocket.end(); });
});

server.listen(localPort, "127.0.0.1");
`.trim()

  // Write proxy script to temp file
  const proxyPath = "/tmp/ovms-proxy.js"
  writeFileSync(proxyPath, proxyScript)
  
  // Spawn proxy as background process
  const proc = spawn("node", [proxyPath], { detached: true, stdio: "ignore" })
  proc.unref()
  
  // Write PID
  if (proc.pid) {
    writeFileSync(PROXY_PID_FILE, proc.pid.toString())
    log("[ovms-plugin] proxy started with PID", proc.pid)
  }
}

let joined = false

async function start(noWait = false): Promise<void> {
  log("[ovms-plugin] start() called, joined=", joined)
  
  if (joined) {
    log("[ovms-plugin] already joined, returning")
    return
  }

  withLock(() => {
    const state = readState()
    log("[ovms-plugin] lock acquired, state=", state)

    // Detect Windows host IP dynamically
    const windowsHostIP = getWindowsHostIP()
    
    // Start proxy if not running
    if (!isProxyRunning()) {
      startProxy(windowsHostIP)
    } else {
      log("[ovms-plugin] proxy already running")
    }

    // Check if OVMS is already running by querying tasklist
    const actualPid = getOvmsPid()
    log("[ovms-plugin] getOvmsPid() returned:", actualPid)

    if (actualPid) {
      // OVMS is running - check if we spawned it
      if (state.pid === actualPid && state.spawned) {
        // We spawned it previously - just increment count
        writeState({ count: state.count + 1, pid: actualPid, spawned: true, host: windowsHostIP })
        log("[ovms-plugin] OVMS running (we spawned it) with PID", actualPid, "count=", state.count + 1)
      } else {
        // External OVMS - don't take ownership, but track count
        writeState({ count: state.count + 1, pid: null, spawned: false, host: windowsHostIP })
        log("[ovms-plugin] OVMS running externally, not taking ownership, count=", state.count + 1)
      }
      joined = true
      return
    }

    // OVMS not running - spawn new instance
    log("[ovms-plugin] spawning OVMS...")
    const proc = spawn(
      CMD,
      ["/c", `cd /d ${OVMS.dir} && call setupvars.bat && start /b ovms.exe --config_path models\\config.json --port ${OVMS.port} --rest_port ${OVMS.restPort}`],
      { detached: true, stdio: "ignore" },
    )
    proc.unref()
    
    // Wait a moment for OVMS to start, then get its actual PID
    const start = Date.now()
    let newPid: number | null = null
    while (Date.now() - start < 5000) {
      newPid = getOvmsPid()
      if (newPid) {
        log("[ovms-plugin] found OVMS PID:", newPid)
        break
      }
      const syncStart = Date.now()
      while (Date.now() - syncStart < 200) {} // spin 200ms
    }
    
    if (!newPid) {
      log("[ovms-plugin] WARNING: Could not get OVMS PID after spawn")
      newPid = proc.pid ?? null
    }
    
    writeState({ count: state.count + 1, pid: newPid, spawned: true, host: windowsHostIP })
    log("[ovms-plugin] spawned OVMS with PID", newPid)
    joined = true
  })

  // Wait for OVMS to be ready
  if (!noWait) {
    log("[ovms-plugin] waiting for ready...")
    await waitReady()
    log("[ovms-plugin] waitReady done")
  }
}

function stop() {
  if (!joined) return
  
  withLock(() => {
    const state = readState()
    const newCount = Math.max(0, state.count - 1)
    
    log("[ovms-plugin] stop() called, state=", state, "newCount=", newCount)

    if (newCount === 0 && state.spawned && state.pid) {
      // Last instance AND we spawned it - kill it (fire and forget)
      log("[ovms-plugin] killing OVMS PID", state.pid)
      spawn(CMD, ["/c", `taskkill /F /PID ${state.pid}`], { stdio: "ignore" }).unref()
      
      // Also kill proxy
      if (existsSync(PROXY_PID_FILE)) {
        try {
          const proxyPid = parseInt(readFileSync(PROXY_PID_FILE, "utf8").trim(), 10)
          if (proxyPid) {
            log("[ovms-plugin] killing proxy PID", proxyPid)
            process.kill(proxyPid, "SIGTERM")
            writeFileSync(PROXY_PID_FILE, "")
          }
        } catch (e) {
          log("[ovms-plugin] failed to kill proxy:", e)
        }
      }
      
      writeState({ count: 0, pid: null, spawned: false })
    } else {
      writeState({ count: newCount, pid: state.pid, spawned: state.spawned && newCount > 0 })
      log("[ovms-plugin] decremented count to", newCount)
    }
    
    joined = false
  })
}

export default function ovmsPlugin(_input: PluginInput, _options?: PluginOptions): Hooks {
  log("[ovms-plugin] starting plugin (async)...")
  
  // Start OVMS asynchronously without waiting
  start(true).catch(err => log("[ovms-plugin] background start error:", err))
  
  return {
    "session.end": async () => {
      log("[ovms-plugin] session.end called")
      stop()
    },
    "embeddings:request": async (event: Event) => {
      if (!await isReady()) {
        log("[ovms-plugin] OVMS not ready, starting...")
        await start(false)
      }
      return event
    },
  }
}
