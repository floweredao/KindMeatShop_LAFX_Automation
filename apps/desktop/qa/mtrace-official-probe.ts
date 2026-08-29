import { createMtraceOpenApiGateway } from "../../../src/mtrace-gateway.ts"

const serviceKey = process.env["MTRACE_SERVICE_KEY"]?.trim()
if (serviceKey === undefined || serviceKey.length === 0) {
  throw new Error("MTRACE_SERVICE_KEY is required")
}

const connection = await createMtraceOpenApiGateway({ serviceKey }).checkConnection()
if (connection.kind !== "connected") {
  throw new Error(`Official Mtrace readiness failed: ${connection.reason}`)
}

console.log(JSON.stringify({ kind: "connected", provider: "mtrace_domestic" }))
