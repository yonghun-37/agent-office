import { directoryKey } from '@agent-office/opencode-adapter/files'
import { setTimeout as sleep } from 'node:timers/promises'
import type { OpenCodeClient, Step } from '@agent-office/opencode-adapter'

type Listener = {
  client: OpenCodeClient
  apply: (step: Step) => void | Promise<void>
  runtimeChanged?: (event: string) => void
  connected?: () => void
}
interface Source {
  abort: AbortController
  listeners: Map<string, Listener>
  task: Promise<void>
}

/** Server event streams contain all directories. Fan out only to verified project locations. */
export class Subscriptions {
  private sources = new Map<string, Source>()
  has(url: string, directory: string) {
    return this.sources.get(url)?.listeners.has(directoryKey(directory)) ?? false
  }
  add(url: string, directory: string, client: OpenCodeClient, listener: Listener) {
    let source = this.sources.get(url)
    if (!source) {
      const listeners = new Map<string, Listener>([[directoryKey(directory), listener]])
      const abort = new AbortController()
      const task = (async () => {
        while (!abort.signal.aborted) {
          try {
            for await (const step of client.steps(
              abort.signal,
              () => {
                for (const listener of listeners.values()) listener.connected?.()
              },
              (directory) => listeners.get(directoryKey(directory))?.client,
              (directory, event) => {
                if (directory) listeners.get(directoryKey(directory))?.runtimeChanged?.(event)
                else for (const listener of listeners.values()) listener.runtimeChanged?.(event)
              },
            )) {
              if (step.directory) await listeners.get(directoryKey(step.directory))?.apply(step)
            }
          } catch {
            // The adapter handles ordinary disconnects. Retry failed discovery or a restarted server too.
          }
          if (!abort.signal.aborted) await sleep(1000, undefined, { signal: abort.signal }).catch(() => {})
        }
      })()
      source = { abort, listeners, task }
      this.sources.set(url, source)
    } else {
      if (source.listeners.has(directoryKey(directory))) throw new Error('Duplicate upstream project location')
      source.listeners.set(directoryKey(directory), listener)
    }
    const active = source
    return async () => {
      active.listeners.delete(directoryKey(directory))
      if (!active.listeners.size) {
        active.abort.abort()
        this.sources.delete(url)
        await active.task
      }
    }
  }
}
