// Binary fixtures made at test time from code (the repository holds no .parquet file): INVENTED rows only.
import { parquetWriteBuffer } from 'hyparquet-writer'

/** 30 invented rows sorted by entity_id, in row groups of 4 rows, with min/max statistics (as the export writes its
 * tables, there with zstd): entity X{i//3}-S-{i}-phospho, time i % 3, value i / 10 or null when i % 7 == 0. */
export function rowGroupsParquet(): Uint8Array {
  const n = 30
  const ids = Array.from({ length: n }, (_, i) => `X${String(Math.floor(i / 3)).padStart(4, '0')}-S-${i}-phospho`)
  const order = ids.map((_, i) => i).sort((a, b) => (ids[a] < ids[b] ? -1 : ids[a] > ids[b] ? 1 : 0))
  return new Uint8Array(
    parquetWriteBuffer({
      columnData: [
        { name: 'entity_id', data: order.map((i) => ids[i]), type: 'STRING' },
        { name: 'time', data: order.map((i) => i % 3), type: 'DOUBLE' },
        { name: 'value', data: order.map((i) => (i % 7 === 0 ? null : i / 10)), type: 'DOUBLE' },
      ],
      rowGroupSize: 4,
      statisticsTruncateLength: Infinity,
    }),
  )
}
