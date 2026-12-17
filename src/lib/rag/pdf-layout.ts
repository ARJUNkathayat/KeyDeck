export interface PdfPositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

function groupSingleStreamLines(items: PdfPositionedItem[]): string[] {
  if (items.length === 0) return [];
  // Sort top-to-bottom (PDF Y grows upward), then left-to-right
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: PdfPositionedItem[][] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow || Math.abs(lastRow[0].y - item.y) > 4.5) {
      rows.push([item]);
    } else {
      lastRow.push(item);
    }
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      let line = "";
      let prevEndX: number | null = null;
      for (const item of row) {
        const piece = item.str;
        if (!piece) continue;
        if (prevEndX !== null) {
          const gap = item.x - prevEndX;
          if (gap > 1 && !line.endsWith(" ") && !piece.startsWith(" ")) {
            line += " ";
          }
        }
        line += piece;
        prevEndX = item.x + Math.max(0, item.width);
      }
      return line.replace(/\s+/g, " ").trim();
    })
    .filter((l) => l.length > 0);
}

/**
 * Clusters PDF text items by X-coordinate columns when a page uses a multi-column
 * layout (e.g. 2-column academic papers), keeping full-width top headers and
 * bottom footers in vertical reading order, then grouping lines by Y-coordinate.
 */
export function groupPdfTextItemsByColumns(
  rawItems: PdfPositionedItem[],
  explicitPageWidth?: number
): string[] {
  const items = rawItems.filter((it) => it.str.trim().length > 0);
  if (items.length === 0) return [];

  const minX = Math.min(...items.map((i) => i.x));
  const maxX = Math.max(...items.map((i) => i.x + Math.max(1, i.width)));
  const spanWidth = Math.max(1, (explicitPageWidth ?? maxX) - Math.min(0, minX));

  // Search for a vertical gutter in the middle band (35%..65% of page width)
  const searchStart = Math.min(0, minX) + spanWidth * 0.35;
  const searchEnd = Math.min(0, minX) + spanWidth * 0.65;
  const step = Math.max(4, spanWidth / 80);

  let bestGutterX: number | null = null;
  let minCrossings = Infinity;

  for (let gx = searchStart; gx <= searchEnd; gx += step) {
    let crossings = 0;
    for (const item of items) {
      const start = item.x;
      const end = item.x + Math.max(1, item.width);
      // Item crosses the candidate gutter strip [gx - 4, gx + 4]
      if (start < gx - 4 && end > gx + 4) {
        crossings += 1;
      }
    }
    if (crossings < minCrossings) {
      minCrossings = crossings;
      bestGutterX = gx;
    }
  }

  if (bestGutterX === null) {
    return groupSingleStreamLines(items);
  }

  const gutterX = bestGutterX;
  const leftItems: PdfPositionedItem[] = [];
  const rightItems: PdfPositionedItem[] = [];
  const spanningItems: PdfPositionedItem[] = [];

  for (const item of items) {
    const end = item.x + Math.max(1, item.width);
    if (end <= gutterX + 4) {
      leftItems.push(item);
    } else if (item.x >= gutterX - 4) {
      rightItems.push(item);
    } else {
      spanningItems.push(item);
    }
  }

  // Confirm both sides genuinely form vertical columns with overlapping Y range
  const leftLines = groupSingleStreamLines(leftItems);
  const rightLines = groupSingleStreamLines(rightItems);

  if (leftLines.length < 3 || rightLines.length < 3) {
    return groupSingleStreamLines(items);
  }

  const leftMinY = Math.min(...leftItems.map((i) => i.y));
  const leftMaxY = Math.max(...leftItems.map((i) => i.y));
  const rightMinY = Math.min(...rightItems.map((i) => i.y));
  const rightMaxY = Math.max(...rightItems.map((i) => i.y));

  const overlapMinY = Math.max(leftMinY, rightMinY);
  const overlapMaxY = Math.min(leftMaxY, rightMaxY);

  // If left and right blocks don't overlap vertically, it's single-column content
  if (overlapMaxY - overlapMinY < 20) {
    return groupSingleStreamLines(items);
  }

  const columnTopY = Math.max(leftMaxY, rightMaxY);
  const columnBottomY = Math.min(leftMinY, rightMinY);

  const topHeaders = spanningItems.filter((i) => i.y > columnTopY - 8);
  const midSpanning = spanningItems.filter(
    (i) => i.y <= columnTopY - 8 && i.y >= columnBottomY + 8
  );
  const bottomFooters = spanningItems.filter((i) => i.y < columnBottomY + 8);

  // If too many spanning lines appear inside the column body itself, it's single-column text
  if (midSpanning.length > Math.max(4, Math.floor((leftLines.length + rightLines.length) * 0.25))) {
    return groupSingleStreamLines(items);
  }

  return [
    ...groupSingleStreamLines(topHeaders),
    ...groupSingleStreamLines(leftItems),
    ...groupSingleStreamLines(rightItems),
    ...groupSingleStreamLines(bottomFooters),
  ];
}
