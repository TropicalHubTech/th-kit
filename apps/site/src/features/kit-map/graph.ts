// Layout of the package map, computed at build time from the dependency data. Nothing here is hand placed: a new
// package or a new dependency moves the drawing by itself.

export interface GraphInput {
  slug: string;
  dependencies: readonly string[];
}

export interface PlacedNode {
  slug: string;
  depth: number;
  /** Centre, in the view box units. */
  x: number;
  y: number;
  /** Order in which the node appears during the entrance (foundations first). */
  sequence: number;
  /** The slugs whose focus lights this node: itself, everything it leans on and everything that leans on it. */
  litBy: string[];
}

export interface PlacedEdge {
  from: string;
  to: string;
  path: string;
  depth: number;
  litBy: string[];
}

export interface GraphLayout {
  width: number;
  height: number;
  nodeWidth: number;
  nodeHeight: number;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  standalone: string[];
  /** Horizontal centre of each depth column. */
  columns: number[];
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function depthsOf(packages: readonly GraphInput[]): Map<string, number> {
  const bySlug = new Map(packages.map((pkg) => [pkg.slug, pkg]));
  const depths = new Map<string, number>();
  const visit = (slug: string, trail: Set<string>): number => {
    const known = depths.get(slug);
    if (known !== undefined) return known;
    if (trail.has(slug))
      throw new Error(`The package map found a dependency cycle through "${slug}".`);
    trail.add(slug);
    const deps = (bySlug.get(slug)?.dependencies ?? []).filter((dep) => bySlug.has(dep));
    const depth = deps.length === 0 ? 0 : 1 + Math.max(...deps.map((dep) => visit(dep, trail)));
    trail.delete(slug);
    depths.set(slug, depth);
    return depth;
  };
  for (const pkg of packages) visit(pkg.slug, new Set());
  return depths;
}

/** Ancestors and descendants of every node, for the highlight. */
function chains(packages: readonly GraphInput[]): {
  up: Map<string, Set<string>>;
  down: Map<string, Set<string>>;
} {
  const deps = new Map(packages.map((pkg) => [pkg.slug, pkg.dependencies]));
  const dependents = new Map<string, string[]>(packages.map((pkg) => [pkg.slug, []]));
  for (const pkg of packages)
    for (const dep of pkg.dependencies) dependents.get(dep)?.push(pkg.slug);
  const walk = (start: string, next: (slug: string) => readonly string[]) => {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0)
      for (const slug of next(queue.shift()!))
        if (!seen.has(slug)) {
          seen.add(slug);
          queue.push(slug);
        }
    return seen;
  };
  return {
    up: new Map(packages.map((pkg) => [pkg.slug, walk(pkg.slug, (slug) => deps.get(slug) ?? [])])),
    down: new Map(
      packages.map((pkg) => [pkg.slug, walk(pkg.slug, (slug) => dependents.get(slug) ?? [])]),
    ),
  };
}

/** A left-to-right layered drawing: one column per depth, curves from a dependency to what uses it. */
export function layoutMap(
  packages: readonly GraphInput[],
  geometry = { width: 1200, nodeWidth: 300, nodeHeight: 76, rowGap: 64, padding: 8 },
): GraphLayout {
  const { width, nodeWidth, nodeHeight, rowGap, padding } = geometry;
  const slugs = new Set(packages.map((pkg) => pkg.slug));
  const usedBy = new Set(
    packages.flatMap((pkg) => pkg.dependencies.filter((dep) => slugs.has(dep))),
  );
  const standalone = packages
    .filter(
      (pkg) =>
        pkg.dependencies.filter((dep) => slugs.has(dep)).length === 0 && !usedBy.has(pkg.slug),
    )
    .map((pkg) => pkg.slug);
  const connected = packages.filter((pkg) => !standalone.includes(pkg.slug));
  const depths = depthsOf(connected);
  const layerCount = Math.max(0, ...depths.values()) + 1;
  const layers: string[][] = Array.from({ length: layerCount }, () => []);
  for (const pkg of connected) layers[depths.get(pkg.slug)!]!.push(pkg.slug);

  const neighbours = new Map<string, string[]>(connected.map((pkg) => [pkg.slug, []]));
  for (const pkg of connected)
    for (const dep of pkg.dependencies)
      if (neighbours.has(dep)) {
        neighbours.get(pkg.slug)!.push(dep);
        neighbours.get(dep)!.push(pkg.slug);
      }

  // Order each layer by the mean position of its neighbours, sweeping both ways a few times.
  const order = new Map<string, number>();
  const reindex = () =>
    layers.forEach((layer) => layer.forEach((slug, index) => order.set(slug, index)));
  reindex();
  for (let sweep = 0; sweep < 6; sweep++) {
    const sequence = sweep % 2 === 0 ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of sequence) {
      const score = (slug: string) => {
        const placed = neighbours.get(slug)!.map((other) => order.get(other)!);
        return placed.length === 0 ? order.get(slug)! : mean(placed);
      };
      layer.sort((a, b) => score(a) - score(b));
      reindex();
    }
  }

  // Small kits are drawn with the best of every ordering; a large one keeps the sweep result.
  const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));
  const permutations = (items: string[]): string[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((item, index) =>
          permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
            item,
            ...rest,
          ]),
        );
  const rowStep = nodeHeight + rowGap;
  const columns = layers.map((_, index) =>
    layerCount === 1 ? width / 2 : nodeWidth / 2 + (index * (width - nodeWidth)) / (layerCount - 1),
  );
  const { up, down } = chains(connected);
  const litBy = (slugsLit: (focus: string) => boolean) =>
    connected.map((pkg) => pkg.slug).filter(slugsLit);

  const draw = (layers: string[][]) => {
    // Rows: the widest layer sits on whole rows, the others centre on their neighbours without overlapping.
    const rows = new Map<string, number>();
    const widest = layers.reduce(
      (best, layer, index) => (layer.length > layers[best]!.length ? index : best),
      0,
    );
    layers[widest]!.forEach((slug, index) => rows.set(slug, index));
    const rowCount = layers[widest]!.length;
    const byDistance = layers
      .map((layer, index) => ({ layer, distance: Math.abs(index - widest) }))
      .filter(({ distance }) => distance > 0)
      .sort((a, b) => a.distance - b.distance);
    for (const { layer } of byDistance) {
      const wanted = layer.map((slug) => {
        const placed = neighbours.get(slug)!.filter((other) => rows.has(other));
        return placed.length === 0 ? 0 : mean(placed.map((other) => rows.get(other)!));
      });
      const positions = [...wanted];
      for (let index = 1; index < positions.length; index++)
        positions[index] = Math.max(positions[index]!, positions[index - 1]! + 1);
      const overflow = positions[positions.length - 1]! - (rowCount - 1);
      if (overflow > 0)
        for (let index = 0; index < positions.length; index++) positions[index]! -= overflow;
      for (let index = positions.length - 2; index >= 0; index--)
        positions[index] = Math.min(positions[index]!, positions[index + 1]! - 1);
      layer.forEach((slug, index) => rows.set(slug, Math.max(0, positions[index]!)));
    }

    const height = padding * 2 + nodeHeight + (rowCount - 1) * rowStep;

    let sequence = 0;
    const nodes: PlacedNode[] = layers.flatMap((layer, depth) =>
      [...layer]
        .sort((a, b) => rows.get(a)! - rows.get(b)!)
        .map((slug) => ({
          slug,
          depth,
          x: columns[depth]!,
          y: Math.round((padding + nodeHeight / 2 + rows.get(slug)! * rowStep) * 10) / 10,
          sequence: sequence++,
          litBy: litBy((focus) => up.get(focus)!.has(slug) || down.get(focus)!.has(slug)),
        })),
    );
    const placed = new Map(nodes.map((node) => [node.slug, node]));

    // An edge that skips a column runs through the gap between that column's nodes instead of hiding behind one.
    const gapUse = new Map<string, number>();
    const gapThrough = (depth: number, wantedY: number) => {
      const ys = nodes.filter((node) => node.depth === depth).map((node) => node.y);
      const gaps = ys
        .slice(1)
        .map((y, index) => (y + ys[index]!) / 2)
        .concat(ys.length === 1 ? [ys[0]! - rowStep / 2, ys[0]! + rowStep / 2] : []);
      const best = gaps.reduce((a, b) => (Math.abs(b - wantedY) < Math.abs(a - wantedY) ? b : a));
      const key = `${depth}:${best}`;
      const used = gapUse.get(key) ?? 0;
      gapUse.set(key, used + 1);
      const spread = used === 0 ? 0 : (used % 2 === 1 ? -1 : 1) * Math.ceil(used / 2) * 10;
      return Math.min(height - padding, Math.max(padding, best + spread));
    };
    const curve = (points: [number, number][]) =>
      points
        .slice(1)
        .map(([x, y], index) => {
          const [px, py] = points[index]!;
          const bend = (x - px) / 2;
          return `C ${px + bend} ${py}, ${x - bend} ${y}, ${x} ${y}`;
        })
        .reduce((path, segment) => `${path} ${segment}`, `M ${points[0]![0]} ${points[0]![1]}`);

    let travel = 0;
    const segments: [number, number][][] = [];
    const edges: PlacedEdge[] = connected.flatMap((pkg) =>
      pkg.dependencies
        .filter((dep) => placed.has(dep))
        .map((dep) => {
          const start = placed.get(dep)!;
          const end = placed.get(pkg.slug)!;
          const x1 = start.x + nodeWidth / 2;
          const x2 = end.x - nodeWidth / 2;
          const points: [number, number][] = [[x1, start.y]];
          for (let depth = start.depth + 1; depth < end.depth; depth++) {
            const column = columns[depth]!;
            const wanted = start.y + ((end.y - start.y) * (column - x1)) / (x2 - x1);
            const y = gapThrough(depth, wanted);
            points.push([column - nodeWidth / 2, y], [column + nodeWidth / 2, y]);
          }
          points.push([x2, end.y]);
          travel += points
            .slice(1)
            .reduce((sum, [, y], index) => sum + Math.abs(y - points[index]![1]), 0);
          segments.push(points);
          return {
            from: dep,
            to: pkg.slug,
            depth: start.depth,
            path: curve(points),
            litBy: litBy(
              (focus) =>
                (up.get(focus)!.has(dep) && up.get(focus)!.has(pkg.slug)) ||
                (down.get(focus)!.has(dep) && down.get(focus)!.has(pkg.slug)),
            ),
          };
        }),
    );

    // Cost: vertical travel of every line, plus a heavy price for each pair of lines that cross.
    const pieces = segments.flatMap((points, owner) =>
      points.slice(1).map((point, index) => ({ owner, from: points[index]!, to: point })),
    );
    let crossings = 0;
    for (let i = 0; i < pieces.length; i++)
      for (let j = i + 1; j < pieces.length; j++) {
        const p = pieces[i]!;
        const q = pieces[j]!;
        if (p.owner === q.owner || p.from[0] !== q.from[0] || p.to[0] !== q.to[0]) continue;
        if (p.from[1] === q.from[1] || p.to[1] === q.to[1]) continue;
        if (Math.sign(p.from[1] - q.from[1]) !== Math.sign(p.to[1] - q.to[1])) crossings++;
      }
    return { height, nodes, edges, cost: travel + crossings * rowStep * 3 };
  };
  let best = draw(layers);
  if (layers.reduce((product, layer) => product * factorial(layer.length), 1) <= 20_000) {
    const choices = layers.map(permutations);
    const pick = (index: number, chosen: string[][]): void => {
      if (index === choices.length) {
        const candidate = draw(chosen);
        if (candidate.cost < best.cost) best = candidate;
        return;
      }
      for (const option of choices[index]!) pick(index + 1, [...chosen, option]);
    };
    pick(0, []);
  }
  const { height, nodes, edges } = best;

  return { width, height, nodeWidth, nodeHeight, nodes, edges, standalone, columns };
}

/** The narrow drawing: every package on its own row, grouped by depth, dependencies drawn as arcs in a left gutter. */
export function layoutColumn(
  map: GraphLayout,
  geometry = { rowHeight: 72, headerHeight: 44, gutter: 64 },
): {
  height: number;
  gutter: number;
  headers: { depth: number; y: number }[];
  rows: { slug: string; y: number }[];
  arcs: (PlacedEdge & { span: number })[];
} {
  const { rowHeight, headerHeight, gutter } = geometry;
  const ordered = [...map.nodes].sort((a, b) => a.sequence - b.sequence);
  const headers: { depth: number; y: number }[] = [];
  const rows: { slug: string; y: number }[] = [];
  let cursor = 0;
  ordered.forEach((node, index) => {
    if (index === 0 || ordered[index - 1]!.depth !== node.depth) {
      headers.push({ depth: node.depth, y: cursor });
      cursor += headerHeight;
    }
    rows.push({ slug: node.slug, y: cursor + rowHeight / 2 });
    cursor += rowHeight;
  });
  const centre = new Map(rows.map((row) => [row.slug, row.y]));
  const spans = map.edges.map((edge) => Math.abs(centre.get(edge.to)! - centre.get(edge.from)!));
  const longest = Math.max(1, ...spans);
  const arcs = map.edges.map((edge, index) => {
    const y1 = centre.get(edge.from)!;
    const y2 = centre.get(edge.to)!;
    const span = spans[index]!;
    const reach = 14 + ((gutter - 20) * span) / longest;
    return {
      ...edge,
      span,
      path: `M ${gutter} ${y1} C ${gutter - reach} ${y1}, ${gutter - reach} ${y2}, ${gutter} ${y2}`,
    };
  });
  return { height: cursor, gutter, headers, rows, arcs };
}
