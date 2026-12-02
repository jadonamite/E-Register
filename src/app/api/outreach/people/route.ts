import { NextResponse } from "next/server";
import connectDB from "@/lib/db";
import Member from "@/models/Member";
import ProgramAttendance from "@/models/ProgramAttendance";
import { guardOutreach } from "@/lib/outreach-auth";
import { normPhone } from "@/lib/offline/program-queue";
import { servicesAttended } from "@/lib/promotion";

export const dynamic = "force-dynamic";

const YEAR = 366 * 86_400_000;

type Doc = {
  _id: unknown;
  name: string;
  phone: string;
  status: "Member" | "FirstTimer";
  cell?: string;
  role?: string;
  churchDept?: string;
  attendance?: { date: Date; serviceType: string }[];
  promotedAt?: Date | null;
  createdAt?: Date;
};

/**
 * GET — everyone on the register, for Cell Ministry: members and first-timers with how many Sunday and
 * Wednesday services they have attended and when (last year), plus the phones that have checked in at a program. Contact
 * details beyond the phone are left out.
 */
export async function GET(req: Request) {
  const denied = guardOutreach(req);
  if (denied) return denied;
  try {
    await connectDB();
    const [members, checkins] = await Promise.all([
      Member.find({}, { name: 1, phone: 1, status: 1, cell: 1, role: 1, churchDept: 1, attendance: 1, promotedAt: 1, createdAt: 1 }).lean<Doc[]>(),
      ProgramAttendance.distinct("phone"),
    ]);
    const people = members.map((m) => {
      const att = m.attendance ?? [];
      const last = att.reduce<Date | null>((a, r) => (!a || new Date(r.date) > a ? new Date(r.date) : a), null);
      const sundays = att.filter((a) => a.serviceType === "Sunday").length;
      return {
        id: String(m._id),
        name: m.name,
        phone: normPhone(m.phone),
        status: m.status,
        cell: m.cell?.trim() || null,
        role: m.role ?? "Member",
        department: m.churchDept && m.churchDept !== "None" ? m.churchDept.trim() : null,
        services: servicesAttended(att),
        sundays,
        wednesdays: att.length - sundays - att.filter((a) => a.serviceType !== "Sunday" && a.serviceType !== "Mid-Week").length,
        lastSeen: last ? last.toISOString() : null,
        // Service dates in the last year, as yyyy-mm-dd with S (Sunday) or W (Wednesday).
        dates: att
          .filter((a) => (a.serviceType === "Sunday" || a.serviceType === "Mid-Week") && Date.now() - new Date(a.date).getTime() < YEAR)
          .map((a) => `${new Date(a.date).toISOString().slice(0, 10)}${a.serviceType === "Sunday" ? "S" : "W"}`),
        promotedAt: m.promotedAt ? new Date(m.promotedAt).toISOString() : null,
        createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : null,
      };
    });
    return NextResponse.json({ people, checkedIn: [...new Set((checkins as string[]).map(normPhone))] });
  } catch {
    return NextResponse.json({ error: "Failed to load people" }, { status: 500 });
  }
}
