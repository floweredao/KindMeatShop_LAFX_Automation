import { createMtracePublicGateway } from "../../../src/mtrace-gateway.ts"

const connection = await createMtracePublicGateway().checkConnection()
if (connection.kind !== "connected") {
  throw new Error(`Official Mtrace readiness failed: ${connection.reason}`)
}

console.log(JSON.stringify({ kind: "connected", provider: "mtrace_domestic" }))
