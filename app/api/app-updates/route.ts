import { localSettings } from "../../../config/local-settings.mjs";
import { requestJiraHelper } from "../../../lib/jira-helper";
import { assertLocalMutation, errorResponse } from "../../../lib/local-request";
export async function GET(request: Request) {
  try {
    const waiting = new URL(request.url).searchParams.get("wait") === "install";
    if (waiting) assertLocalMutation(request);
    return Response.json(await requestJiraHelper(waiting ? "app-update-wait" : "app-update-status", "GET", undefined, request.signal));
  }
  catch (error) { return errorResponse(error, "Unable to check the updater."); }
}
export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const { action, version, githubToken, remember, jobId } = await request.json();
    if (!["check", "prepare", "forget", "install", "claim", "fail"].includes(action)) return Response.json({ error: "Invalid update action." }, { status: 400 });
    if (["claim", "fail"].includes(action) && Number(new URL(request.url).port) !== localSettings.desktopPort) {
      return Response.json({ error: "The desktop host handles the restart." }, { status: 403 });
    }
    return Response.json(await requestJiraHelper(`app-update-${action}`, "POST", action === "check" ? { githubToken, remember } : { version, jobId }));
  } catch (error) { return errorResponse(error, "Unable to update. Your tasks are unchanged."); }
}
