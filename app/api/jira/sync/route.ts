import { initializeJiraAreas } from "../../../../lib/jira-area-sync";
import { initializeJiraTags } from "../../../../lib/jira-tag-sync";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const options = await request.json().catch(() => ({}));
    const payload = await requestJiraHelper("issues", "POST", { refresh: options.refresh === true, retryPending: options.retryPending === true });
    if (!Array.isArray(payload.issues)) throw new Error("Jira returned an incomplete result.");
    const result = await cacheJiraResult(payload);
    if (payload.tagsMigrated !== true) await initializeJiraTags();
    if (payload.areasMigrated !== true) await initializeJiraAreas();
    return Response.json({ ...result, connected: payload.connected, connectionError: payload.connectionError, message: payload.message, queue: payload.queue });
  } catch (error) { return errorResponse(error, "Unable to sync Jira."); }
}
