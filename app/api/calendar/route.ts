import { ensureTaskSchema } from "../../../db/tasks";
import { readGoogleCalendarSnapshot } from "../../../lib/google-calendar-snapshot.mjs";
import { requestJiraHelper } from "../../../lib/jira-helper";
import { assertLocalMutation, errorResponse } from "../../../lib/local-request";

export async function GET(request: Request) {
  try {
    assertLocalMutation(request);
    return Response.json((await requestJiraHelper("calendar-status")).calendar);
  } catch (error) { return errorResponse(error, "Unable to check Google Calendar."); }
}

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const body = await request.json().catch(() => null);
    if (!["configure", "disconnect", "events", "mirror-setting", "reconcile"].includes(body?.action)) {
      return Response.json({ error: "Choose a Google Calendar action." }, { status: 400 });
    }
    const payload = body.action === "reconcile"
      ? await readGoogleCalendarSnapshot(await ensureTaskSchema())
      : body;
    return Response.json((await requestJiraHelper(`calendar-${body.action}`, "POST", payload)).calendar);
  } catch (error) { return errorResponse(error, "Unable to open Google Calendar."); }
}
