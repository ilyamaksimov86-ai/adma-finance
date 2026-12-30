// Callers supply a deterministic ordering ending in a unique column.
export async function readAllRows(makeQuery, { pageSize = 250, maxRows = 50000 } = {}) {
  const rows = [];
  let total = null;
  while (true) {
    const offset = rows.length;
    const { data, error, count } = await makeQuery(offset === 0).range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('invalid_query_rows');
    if (offset === 0 && Number.isSafeInteger(count) && count >= 0) {
      total = count;
      if (total > maxRows) throw new Error('row_limit_exceeded');
    }
    if (data.length === 0) {
      if (total !== null && offset < total) throw new Error('incomplete_query_rows');
      return rows;
    }
    if (offset + data.length > maxRows) throw new Error('row_limit_exceeded');
    // A PostgREST row cap may be smaller than the range; only empty means done.
    rows.push(...data);
    if (total !== null && rows.length >= total) return rows;
  }
}
