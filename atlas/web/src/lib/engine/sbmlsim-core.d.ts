// The part of sbmlsim-core 0.106.0's pool (node_modules/sbmlsim-core/pool.mjs; the package ships no types) that the
// Explore page's engine uses, as that module documents it.
declare module 'sbmlsim-core/pool' {
  /** A request prepared once in the pool, simulated again with new values of its varying ids. */
  export interface PreparedPoolSimulation {
    readonly nValues: number
    close(): void
  }

  /** nRows rows of columns.length values, row major. */
  export interface SimulationTable {
    columns: string[]
    nRows: number
    values: Float64Array
  }

  export interface JobOptions {
    signal?: AbortSignal
    deadlineMs?: number
    hardAbort?: boolean
  }

  export interface Pool {
    addModel(key: string, model: WebAssembly.Module | Uint8Array, description: string | object): Promise<void>
    removeModel(key: string): boolean
    prepare(key: string, request: object | string, options?: { varying?: string[] }): Promise<PreparedPoolSimulation>
    simulatePrepared(plan: PreparedPoolSimulation, values: number[] | Float64Array, options?: JobOptions): Promise<SimulationTable>
    close(): void
  }

  export interface PoolOptions {
    engine: WebAssembly.Module | Uint8Array
    mathlib: WebAssembly.Module | Uint8Array
    workers?: number
    /** a module Web Worker without it */
    createWorker?: (url: URL) => unknown
    workerUrl?: URL | string
    deadlineMs?: number
  }

  export function createPool(options: PoolOptions): Promise<Pool>
}
