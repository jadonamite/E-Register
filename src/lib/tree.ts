import connectDB from "@/lib/db";
import HierarchyNode from "@/models/HierarchyNode";

/**
 * Where the church structure comes from. Once CELLMINISTRY_API and STRUCTURE_API_KEY are set, the tree
 * is read from Cell Ministry, which owns it, and this app stops editing its own copy. Without them the
 * local `groups` collection is used as before.
 *
 * Nodes keep the shape the rest of the app expects. Imported units keep their old id, so contacts,
 * programs and service sessions that point at them still match.
 */

export const LEVELS = ["ZONE", "GROUP", "CHAPTER", "PCF", "TEAM", "SENIOR_CELL", "CELL"] as const;
export type TreeLevel = (typeof LEVELS)[number];

export interface TreeNode {
  _id: string;
  name: string;
  level: TreeLevel;
  parentId: string | null;
  code: string | null;
}

type RemoteUnit = {
  id: string;
  ref: string;
  parentRef: string | null;
  name: string;
  level: string;
  kind: "cell" | "department";
  code: string | null;
};

export function structureFromCellMinistry(): boolean {
  return Boolean(process.env.CELLMINISTRY_API && process.env.STRUCTURE_API_KEY);
}

const asLevel = (name: string) => name.trim().toUpperCase().replace(/\s+/g, "_") as TreeLevel;

async function remoteNodes(): Promise<TreeNode[]> {
  const res = await fetch(`${process.env.CELLMINISTRY_API}/api/structure`, {
    headers: { authorization: `Bearer ${process.env.STRUCTURE_API_KEY}` },
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Cell Ministry answered ${res.status}`);
  const { units } = (await res.json()) as { units: RemoteUnit[] };

  // Levels this app doesn't know (a client's own, like Church or PCU) and departments are left out;
  // a unit under one of them hangs off the nearest ancestor this app does know.
  const byRef = new Map(units.map((u) => [u.ref, u]));
  const known = (u: RemoteUnit) => u.kind !== "department" && (LEVELS as readonly string[]).includes(asLevel(u.level));
  const nearest = (ref: string | null): string | null => {
    let cur = ref ? byRef.get(ref) : undefined;
    while (cur && !known(cur)) cur = cur.parentRef ? byRef.get(cur.parentRef) : undefined;
    return cur?.ref ?? null;
  };
  return units.filter(known).map((u) => ({
    _id: u.ref,
    name: u.name,
    level: asLevel(u.level),
    parentId: nearest(u.parentRef),
    code: u.code,
  }));
}

/** Every node of the structure, sorted by name. */
export async function treeNodes(): Promise<TreeNode[]> {
  if (structureFromCellMinistry()) {
    return (await remoteNodes()).sort((a, b) => a.name.localeCompare(b.name));
  }
  await connectDB();
  type Doc = { _id: unknown; name: string; level: TreeLevel; parentId: unknown; code?: string | null };
  const docs = await HierarchyNode.find({}).sort({ name: 1 }).lean<Doc[]>();
  return docs.map((d) => ({
    _id: String(d._id),
    name: d.name,
    level: d.level,
    parentId: d.parentId ? String(d.parentId) : null,
    code: d.code ?? null,
  }));
}

export async function nodeExists(id: string): Promise<boolean> {
  return (await treeNodes()).some((n) => n._id === String(id));
}

export async function namesById(ids: string[]): Promise<Map<string, string>> {
  const want = new Set(ids.map(String));
  return new Map((await treeNodes()).filter((n) => want.has(n._id)).map((n) => [n._id, n.name]));
}

export async function teamsByCode(codes: string[]): Promise<Map<string, string>> {
  const want = new Set(codes);
  return new Map(
    (await treeNodes()).filter((n) => n.level === "TEAM" && n.code && want.has(n.code)).map((n) => [n.code!, n.name])
  );
}
