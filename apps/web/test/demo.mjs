import { startDemo as startIsolatedDemo } from '../../../scripts/viewer-demo.mjs'

// Workspace suites run serially and share the reserved test ports.
const testPorts = { upstream: 9060, model: 9061, mcp: 9062, readOnly: 9063, bridge: 9069 }

export function startDemo(adminPassword, options = {}) {
  return startIsolatedDemo(adminPassword, { ...options, testPorts: options.testPorts ?? testPorts })
}
