// The SQL page's guard (read-only, one statement, no file or URL functions) and its Arrow columns (nulls stay null).
import { describe, it, expect } from 'vitest'
import * as arrow from 'apache-arrow'
import { refuse, column, viewName } from '../../src/lib/sql/duck'

describe('SQL page', () => {
  it('runs read-only statements only', () => {
    expect(refuse('SELECT 1')).toBeNull()
    expect(refuse('  -- a comment\nWITH a AS (SELECT 1) SELECT * FROM a;')).toBeNull()
    expect(refuse("SELECT 'a;b' AS x")).toBeNull()
    expect(refuse('DESCRIBE export_measurements')).toBeNull()
    expect(refuse('')).toMatch(/Empty/)
    expect(refuse('SELECT 1; SELECT 2')).toMatch(/One statement/)
    expect(refuse('CREATE TABLE t (a INT)')).toMatch(/Read-only/)
    expect(refuse("COPY (SELECT 1) TO 'x.csv'")).toMatch(/Read-only/)
    expect(refuse('PRAGMA enable_profiling')).toMatch(/Read-only/)
    expect(refuse("SELECT * FROM read_csv('https://example.org/x.csv')")).toMatch(/no file or URL/)
    expect(refuse("SELECT * FROM read_parquet('export/measurements.parquet')")).toMatch(/no file or URL/)
  })
  it('names a view after its path', () => {
    expect(viewName('export/measurements.parquet')).toBe('export_measurements')
    expect(viewName('runs/tfopt_weights.parquet')).toBe('runs_tfopt_weights')
  })
  it('builds Arrow columns from buffers, nulls kept null', () => {
    expect([...column(arrow, [1.5, null, -2], 'DOUBLE')]).toEqual([1.5, null, -2])
    expect([...column(arrow, [3, null, 7], 'INT32')]).toEqual([3, null, 7])
    expect([...column(arrow, [true, null, false], 'BOOLEAN')]).toEqual([true, null, false])
    expect([...column(arrow, ['a', null, 'çé'], 'BYTE_ARRAY')]).toEqual(['a', null, 'çé'])
    expect([...column(arrow, [null, null], 'DOUBLE')]).toEqual([null, null])
    expect([...column(arrow, [[1, 2], null], 'NESTED')]).toEqual(['[1,2]', null])
    expect(column(arrow, [3, null, 7], 'INT64').type.toString()).toBe('Float64')
  })
})
