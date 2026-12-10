import type { ChildProcess, SpawnOptions } from 'node:child_process'

export function opencodeBinary(name?: string): string
export function spawnOpenCode(bin: string, args: string[], options: SpawnOptions): ChildProcess
export function stopChild(child: ChildProcess, options?: { processGroup?: boolean }): Promise<void>
