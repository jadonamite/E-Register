import Member from "@/models/Member";
import OutreachContact from "@/models/OutreachContact";
import { resolveCellChain } from "@/lib/structure";
import { treeNodes } from "@/lib/tree";
import { normPhone } from "@/lib/offline/program-queue";

/** A first-timer becomes a member after this many Sunday or Wednesday services. */
export const MEMBER_AFTER = 3;

const COUNTED = new Set(["Sunday", "Mid-Week"]);

export function servicesAttended(attendance: { serviceType: string }[] = []): number {
  return attendance.filter((a) => COUNTED.has(a.serviceType)).length;
}

/**
 * Promote a first-timer once they have come often enough. Their cell is their own if set, else the
 * cell of the outreach contact with the same phone (the cell that invited them). Without a cell they
 * stay a first-timer: a member always belongs to a cell.
 */
export async function promoteIfDue(memberId: string): Promise<boolean> {
  const m = await Member.findById(memberId).lean<{ status: string; cell?: string; phone: string; attendance: { serviceType: string }[] }>();
  if (!m || m.status !== "FirstTimer" || servicesAttended(m.attendance) < MEMBER_AFTER) return false;

  let cellName = m.cell?.trim() || "";
  if (!cellName) {
    const phone = normPhone(m.phone);
    const contact = await OutreachContact.findOne({ phone: { $in: [phone, phone.replace(/^0/, "+234")] } })
      .sort({ createdAt: -1 })
      .lean<{ groupId: unknown }>();
    if (contact) {
      const node = (await treeNodes()).find((n) => n._id === String(contact.groupId) && n.level === "CELL");
      cellName = node?.name ?? "";
    }
  }
  if (!cellName) return false;
  const chain = await resolveCellChain(cellName);
  if (!chain) return false;

  await Member.updateOne({ _id: memberId, status: "FirstTimer" }, { $set: { status: "Member", ...chain, promotedAt: new Date() } });
  return true;
}
