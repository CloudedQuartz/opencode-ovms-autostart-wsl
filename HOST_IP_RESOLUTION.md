# OVMS Plugin - Dynamic Host IP Resolution

## Problem

The OVMS plugin needs to connect to OVMS running on the Windows host from WSL2. The Windows host IP changes when the network changes, so hardcoding it is not viable.

## Solution: Localhost Proxy

The plugin implements a localhost proxy solution:
1. Detects Windows host IP dynamically from the default gateway (`ip route show`)
2. Spawns a local TCP proxy on WSL `localhost:8093`
3. The proxy forwards requests to the Windows host IP
4. Opencode embeddings config uses `localhost:8093` (static, never changes)

## Implementation

### Dynamic IP Detection

```typescript
function getWindowsHostIP(): string {
  try {
    // Get default gateway (typically the Windows host in WSL2)
    const output = execSync("ip route show | grep default | awk '{print $3}'", { encoding: "utf8" }).trim()
    if (output) {
      log("[ovms-plugin] detected Windows host IP:", output)
      return output
    }
  } catch (e) {
    log("[ovms-plugin] failed to detect Windows host IP:", e)
  }
  // Fallback to localhost (proxy may already be running)
  return "localhost"
}
```

### TCP Proxy

The plugin spawns a Node.js TCP proxy that forwards `localhost:8093` → `windowsHostIP:8093`:

```typescript
const server = net.createServer((localSocket) => {
  const remoteSocket = net.createConnection({ host: targetHost, port: targetPort });
  localSocket.pipe(remoteSocket);
  remoteSocket.pipe(localSocket);
});
server.listen(localPort, "127.0.0.1");
```

### opencode config

In `~/.config/opencode/codebase-index.json`:
```json
{
  "embeddingProvider": "custom",
  "customProvider": {
    "baseUrl": "http://localhost:8093/v3",
    "model": "OpenVINO/Qwen3-Embedding-0.6B-int4-cw-ov",
    "dimensions": 1024
  }
}
```

## Status

✅ Implemented getWindowsHostIP()
✅ Implemented startProxy()
✅ Updated opencode embeddings config to use localhost
✅ Proxy lifecycle management (starts with OVMS, killed on cleanup)
