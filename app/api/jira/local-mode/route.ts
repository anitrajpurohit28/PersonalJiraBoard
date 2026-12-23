import { collectUnmigratedJiraSchedules } from "../../../../db/jira-sync";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const { action, sync } = await request.json();
    const schedules = sync === true && (action === "leave" || action === "resume")
      ? await collectUnmigratedJiraSchedules()
      : undefined;
    return Response.json(await requestJiraHelper("local-mode", "POST", { action, sync, schedules }));
  } catch (error) {
    return errorResponse(error, "Unable to change Local Mode.");
  }
}
