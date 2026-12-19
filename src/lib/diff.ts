/**
 * Line-level LCS diff summary preserving exact line order, indentation, and line numbers.
 */
export function summarizeCodeDiff(oldCode: string, newCode: string, maxItems = 12): string {
  const prevLines = oldCode.split("\n");
  const nextLines = newCode.split("\n");

  // Trim shared prefix & suffix to keep DP matrix tiny on typical edits.
  let start = 0;
  const minLen = Math.min(prevLines.length, nextLines.length);
  while (start < minLen && prevLines[start] === nextLines[start]) {
    start += 1;
  }

  let prevEnd = prevLines.length;
  let nextEnd = nextLines.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prevLines[prevEnd - 1] === nextLines[nextEnd - 1]
  ) {
    prevEnd -= 1;
    nextEnd -= 1;
  }

  if (start === prevEnd && start === nextEnd) {
    return "";
  }

  const a = prevLines.slice(start, prevEnd);
  const b = nextLines.slice(start, nextEnd);
  const m = a.length;
  const n = b.length;

  const edits: string[] = [];

  // Fallback to positional diff if changed region is huge (> 400x400 DP budget).
  if (m * n > 160_000) {
    const span = Math.max(m, n);
    let total = 0;
    for (let i = 0; i < span; i++) {
      if (a[i] === b[i]) continue;
      total += 1;
      if (a[i] !== undefined && edits.length < maxItems) {
        edits.push(`-L${start + i + 1}: ${a[i].slice(0, 120)}`);
      }
      if (b[i] !== undefined && edits.length < maxItems) {
        edits.push(`+L${start + i + 1}: ${b[i].slice(0, 120)}`);
      }
    }
    const extra = total > maxItems ? ` | …(+${total - maxItems} more lines changed)` : "";
    return `${edits.join(" | ")}${extra}`;
  }

  // Standard LCS table on the changed middle window.
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  let totalChanges = 0;
  while (i < m || j < n) {
    if (i < m && j < n && a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (i < m && (j === n || dp[i + 1][j] >= dp[i][j + 1])) {
      totalChanges += 1;
      if (edits.length < maxItems) {
        edits.push(`-L${start + i + 1}: ${a[i].slice(0, 120)}`);
      }
      i += 1;
    } else {
      totalChanges += 1;
      if (edits.length < maxItems) {
        edits.push(`+L${start + j + 1}: ${b[j].slice(0, 120)}`);
      }
      j += 1;
    }
  }

  if (totalChanges > maxItems) {
    edits.push(`…(+${totalChanges - maxItems} more changes)`);
  }

  return edits.join(" | ");
}
