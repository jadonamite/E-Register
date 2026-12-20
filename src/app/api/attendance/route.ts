import { promoteIfDue } from "@/lib/promotion";
import { NextResponse } from "next/server";
import connectDB from "@/lib/db";
import Member from "@/models/Member";
import { getSession } from "@/lib/auth";
import { serviceMatchesISO, serviceDayName } from "@/lib/service-schedule";

const notMarker = () =>
  NextResponse.json({ error: "Sign in as a marker to mark attendance" }, { status: 403 });

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (session?.kind !== "marker") return notMarker();
    await connectDB();

    const { memberId, serviceType, date } = await req.json();

    if (!memberId || !serviceType) {
      return NextResponse.json({ error: "Missing data" }, { status: 400 });
    }

    // Guard against marking a service on the wrong weekday (defense-in-depth;
    // the client blocks this first).
    if (!serviceMatchesISO(serviceType, date)) {
      return NextResponse.json(
        { error: `${serviceType} attendance can only be marked on a ${serviceDayName(serviceType)}` },
        { status: 400 }
      );
    }

    // One atomic write: push the record only when this member has no mark for
    // the same service on the same calendar day. The filter does the duplicate
    // check inside the database, so the member's attendance history is never
    // loaded and two markers tapping at once can't both add a record. The day
    // bounds match DELETE below and the old "same toDateString" check.
    const targetDate = new Date(date);
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    const result = await Member.updateOne(
      {
        _id: memberId,
        attendance: {
          $not: {
            $elemMatch: { serviceType, date: { $gte: startOfDay, $lte: endOfDay } },
          },
        },
      },
      {
        $push: {
          attendance: {
            date: targetDate,
            serviceType: serviceType,
            markedBy: session.name,
            markedAt: new Date()
          }
        }
      }
    );

    if (result.matchedCount === 0) {
      // Nothing matched: either the member is gone, or they're already marked.
      if (!(await Member.exists({ _id: memberId }))) {
        return NextResponse.json({ error: "Member not found" }, { status: 404 });
      }
      return NextResponse.json({ message: "Already marked present" }, { status: 200 });
    }

    const promoted = await promoteIfDue(String(memberId)).catch(() => false);
    return NextResponse.json({ success: true, memberId, promoted }, { status: 200 });

  } catch (error) {
    console.error("Attendance Error:", error);
    return NextResponse.json({ error: "Failed to mark attendance" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await getSession();
    if (session?.kind !== "marker") return notMarker();
    await connectDB();
    const { memberId, serviceType, date } = await req.json();

    const targetDate = new Date(date);
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    // Use $pull for an atomic, reliable deletion. updateOne (not
    // findByIdAndUpdate) so the full attendance history isn't sent back.
    const result = await Member.updateOne(
      { _id: memberId },
      {
        $pull: {
          attendance: {
            serviceType: serviceType,
            date: { $gte: startOfDay, $lte: endOfDay }
          }
        }
      }
    );

    if (result.matchedCount === 0) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, memberId }, { status: 200 });

  } catch (error) {
    console.error("Delete Error:", error);
    return NextResponse.json({ error: "Failed to unmark" }, { status: 500 });
  }
}