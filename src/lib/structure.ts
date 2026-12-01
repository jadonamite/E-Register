import HierarchyNode from "@/models/HierarchyNode";
import { structureFromCellMinistry, treeNodes } from "@/lib/tree";

export interface CellChain {
  zone: string;
  group: string;
  chapter: string;
  pcf: string;
  team: string;
  seniorCell: string;
  cell: string;
}

function exactCaseInsensitive(name: string) {
  return new RegExp(`^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
}

/**
 * Resolve a cell name (case-insensitive) to its canonical chain in the admin
 * structure. The cell is the source of truth: every ancestor is always
 * derived from the HierarchyNode tree, never trusted from client input.
 * Returns null when the cell doesn't exist or its parent chain is broken
 * (i.e. doesn't reach all the way up to a Zone).
 */
export async function resolveCellChain(cellName: string): Promise<CellChain | null> {
  if (!cellName?.trim()) return null;
  if (structureFromCellMinistry()) return remoteChain(cellName);
  const cell = await HierarchyNode.findOne({ level: "CELL", name: exactCaseInsensitive(cellName) }).lean();
  if (!cell) return null;

  const chain: any[] = [cell];
  let current: any = cell;
  while (current.parentId) {
    current = await HierarchyNode.findById(current.parentId).lean();
    if (!current) return null; // broken parent chain
    chain.push(current);
  }
  if (chain.length !== 7) return null; // must reach Zone

  const [c, seniorCell, team, pcf, chapter, group, zone] = chain;
  return {
    cell: c.name,
    seniorCell: seniorCell.name,
    team: team.name,
    pcf: pcf.name,
    chapter: chapter.name,
    group: group.name,
    zone: zone.name,
  };
}

/**
 * The same chain read from Cell Ministry. Optional levels may be skipped there (a cell straight under a
 * PCF), so a missing level is an empty string rather than a broken chain.
 */
async function remoteChain(cellName: string): Promise<CellChain | null> {
  const nodes = await treeNodes();
  const want = cellName.trim().toLowerCase();
  const cell = nodes.find((n) => n.level === "CELL" && n.name.toLowerCase() === want);
  if (!cell) return null;
  const byId = new Map(nodes.map((n) => [n._id, n]));
  const at: Record<string, string> = {};
  for (let cur: typeof cell | undefined = cell; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
    at[cur.level] = cur.name;
  }
  if (!at.ZONE) return null;
  return {
    zone: at.ZONE,
    group: at.GROUP ?? "",
    chapter: at.CHAPTER ?? "",
    pcf: at.PCF ?? "",
    team: at.TEAM ?? "",
    seniorCell: at.SENIOR_CELL ?? "",
    cell: cell.name,
  };
}
