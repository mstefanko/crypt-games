// CDP also reports local blob URLs for images embedded in a GLB. The rig
// request already carries those bytes; only HTTP responses enter this ledger.
export function summarizeNavigation(cdp, base, firstFrameMs) {
  const http = cdp.filter(entry => entry.url.startsWith(base + "/"));
  return Object.fromEntries(["kit", "rigs", "js", "shell"].map(group => {
    const rows = http.filter(entry => entry.group === group && entry.status === 200 &&
      entry.finishMs <= firstFrameMs);
    return [group, {
      requests: rows.length,
      wireBytes: rows.reduce((bytes, row) => bytes + row.wireBytes, 0),
      encodedBodyBytes: rows.reduce((bytes, row) => bytes + row.bodyBytes, 0),
      lastFinishedMs: rows.length ? Math.max(...rows.map(row => row.finishMs)) : null,
    }];
  }));
}
