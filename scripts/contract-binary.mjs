import { opencodeBinary } from './opencode-process.mjs'

export function contractBinary() {
  return opencodeBinary(process.env.AGENT_OFFICE_CONTRACT_BIN || process.env.AGENT_OFFICE_OPENCODE_BIN)
}
