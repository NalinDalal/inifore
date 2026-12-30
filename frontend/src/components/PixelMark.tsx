import { type ReactNode } from 'react';

/**
 * Pixel mark system.
 *
 * A provider gets a deterministic 8x8 pixel glyph derived from a stable hash of
 * its name, so the same provider always renders the same mark. The pattern is
 * mirrored horizontally so it reads as a designed symbol rather than noise.
 *
 * This is the product's signature identity device. It replaces provider logos,
 * which the backend CSP does not permit us to fetch.
 */

/** FNV-1a hash. Stable across sessions and platforms. */
function hashName(name: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The 8x8 patterns, selected by hash. Each is symmetric. */
const PATTERNS: ReadonlyArray<ReadonlyArray<readonly number[]>> = [
  [
    [1, 1, 0, 0, 0, 0, 1, 1],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [1, 1, 0, 0, 0, 0, 1, 1],
  ],
  [
    [1, 1, 1, 0, 0, 1, 1, 1],
    [1, 0, 0, 1, 1, 0, 0, 1],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [1, 0, 0, 1, 1, 0, 0, 1],
    [1, 1, 1, 0, 0, 1, 1, 1],
  ],
  [
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 1, 0, 0, 0, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 0, 1, 1, 1, 1, 0, 1],
    [1, 0, 1, 1, 1, 1, 0, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 0, 0, 1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1],
  ],
  [
    [1, 1, 0, 1, 1, 0, 1, 1],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [1, 1, 0, 1, 1, 0, 1, 1],
  ],
  [
    [0, 0, 1, 1, 1, 1, 0, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 1, 0, 0, 0, 0, 1, 1],
    [1, 0, 0, 1, 1, 0, 0, 1],
    [1, 0, 0, 1, 1, 0, 0, 1],
    [1, 1, 0, 0, 0, 0, 1, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [0, 0, 1, 1, 1, 1, 0, 0],
  ],
  [
    [1, 1, 1, 1, 1, 1, 1, 1],
    [0, 0, 1, 0, 0, 1, 0, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 0, 1, 0, 0, 1, 0, 0],
    [1, 1, 1, 1, 1, 1, 1, 1],
  ],
  [
    [1, 1, 0, 0, 0, 0, 1, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 0, 1, 1, 1, 1, 0, 1],
    [0, 1, 0, 0, 0, 0, 1, 0],
    [0, 1, 0, 0, 0, 0, 1, 0],
    [1, 0, 1, 1, 1, 1, 0, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 1, 0, 0, 0, 0, 1, 1],
  ],
  [
    [1, 0, 0, 1, 1, 0, 0, 1],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [1, 0, 1, 0, 0, 1, 0, 1],
    [0, 1, 0, 1, 1, 0, 1, 0],
    [0, 1, 1, 0, 0, 1, 1, 0],
    [1, 0, 0, 1, 1, 0, 0, 1],
  ],
];

/** Size presets in pixels. The cell count never changes, only the cell size. */
export type PixelMarkSize = 10 | 12 | 14 | 16 | 20 | 28 | 40;

const CELL_COUNT = 8;

/**
 * A deterministic pixel mark for a provider name.
 *
 * @param name - Provider name. The same name always yields the same mark.
 * @param size - Overall pixel size.
 * @param color - Fill colour. Pass a CSS colour or a custom property reference.
 */
export function PixelMark({
  name,
  size = 16,
  color = 'var(--data)',
  title,
}: {
  name: string;
  size?: PixelMarkSize;
  color?: string;
  title?: string;
}): ReactNode {
  const hash = hashName(name || 'unknown');
  const pattern = PATTERNS[hash % PATTERNS.length] ?? PATTERNS[0];
  const cell = size / CELL_COUNT;

  const cells: ReactNode[] = [];
  for (let row = 0; row < CELL_COUNT; row += 1) {
    const line = pattern[row] ?? [];
    for (let column = 0; column < CELL_COUNT; column += 1) {
      if (!line[column]) continue;
      cells.push(
        <rect
          key={`${row}-${column}`}
          x={column * cell}
          y={row * cell}
          width={cell}
          height={cell}
          fill={color}
        />,
      );
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role={title ? 'img' : 'presentation'}
      aria-label={title}
      aria-hidden={title ? undefined : 'true'}
      focusable="false"
      style={{ display: 'block', flex: '0 0 auto' }}
    >
      {title ? <title>{title}</title> : null}
      {cells}
    </svg>
  );
}

/**
 * The source-kind glyph. Shows whether a provider publishes a machine-readable
 * spec or prose only, because that changes how strong the impact evidence is.
 */
export function SourceKindMark({
  kind,
  size = 16,
}: {
  kind: string;
  size?: PixelMarkSize;
}): ReactNode {
  const structured = kind === 'spec';
  const label = structured ? 'Structured spec' : 'Prose source';
  const color = structured ? 'var(--data)' : 'var(--text-tertiary)';
  const cell = size / 8;

  // A spec is a solid grid, a prose source is a broken grid with gaps.
  const cells: ReactNode[] = [];
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const solid = structured;
      const sparse = !solid && (row + column) % 3 !== 0;
      if (!solid && !sparse) continue;
      cells.push(
        <rect
          key={`${row}-${column}`}
          x={column * cell}
          y={row * cell}
          width={cell}
          height={cell}
          fill={color}
        />,
      );
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      focusable="false"
      style={{ display: 'block', flex: '0 0 auto' }}
    >
      <title>{label}</title>
      {cells}
    </svg>
  );
}
