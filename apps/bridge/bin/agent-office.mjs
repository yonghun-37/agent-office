#!/usr/bin/env node
import { main } from '../dist/cli.js'
main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : 'Agent Office command failed')
  process.exitCode = 1
})
