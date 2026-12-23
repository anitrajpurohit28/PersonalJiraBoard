import { jiraTaskKey } from "../../../../../lib/jira-task-route";
import { requestJiraHelper } from "../../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../../lib/jira-result";
import { errorResponse } from "../../../../../lib/local-request";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const refresh = new URL(request.url).searchParams.get("refresh");
    const result = await requestJiraHelper("details", "POST", { key: await jiraTaskKey(context.params), refresh: refresh === "missing" ? refresh : refresh === "1" });
    await cacheJiraResult(result, { complete: false });
    return Response.json({ ...result.details as object, offline: !result.connected });
  } catch (error) { return errorResponse(error, "Unable to load the task's activity."); }
}
