// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/workers/decode.worker.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/// <reference lib="webworker" />
// Parquet decoding off the main thread.
import { decodeParquet } from '../io/parquet'
import type { FileEntry, Table } from '../model/types'

export type DecodeRequest = { id: number; buf: ArrayBuffer; name: string; path: string; entry?: FileEntry }
export type DecodeResponse = { id: number; table?: Table; error?: string; ms?: number }

self.onmessage = async (ev: MessageEvent<DecodeRequest>) => {
  const { id, buf, name, path, entry } = ev.data
  try {
    const t0 = performance.now()
    const table = await decodeParquet(buf, name, path, entry)
    const ms = performance.now() - t0
    const transfer: Transferable[] = []
    for (const c of Object.values(table.columns)) {
      if (c.values instanceof Float64Array) transfer.push(c.values.buffer)
      if (c.valid) transfer.push(c.valid.buffer)
    }
    ;(self as unknown as Worker).postMessage({ id, table, ms } satisfies DecodeResponse, transfer)
  } catch (e) {
    ;(self as unknown as Worker).postMessage({ id, error: (e as Error).message } satisfies DecodeResponse)
  }
}
