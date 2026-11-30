import { requestJiraHelper } from "../../../../lib/jira-helper";
import { errorResponse } from "../../../../lib/local-request";

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const refresh = query.get("refresh");
    return Response.json(await requestJiraHelper("edit-meta", "POST", { key: query.get("key"), refresh: refresh === "missing" ? refresh : refresh === "1" }));
  }
  catch (error) { return errorResponse(error, "Unable to load Jira task details."); }
}
