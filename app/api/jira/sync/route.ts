import { readBoardSnapshot } from "../../../../db/board-snapshot";
import { ensureTaskSchema } from "../../../../db/tasks";
import { collectUnmigratedJiraSchedules } from "../../../../db/jira-sync";
import { areaSyncInfo, initializeJiraAreas } from "../../../../lib/jira-area-sync";
import { initializeJiraTags } from "../../../../lib/jira-tag-sync";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const options = await request.json().catch(() => ({}));
    const refresh = options.refresh === true;
    const schedules = refresh ? await collectUnmigratedJiraSchedules() : [];
    const payload = await requestJiraHelper("issues", "POST", {
      refresh, retryPending: options.retryPending === true, ...(schedules.length ? { schedules } : {}),
    });
    if (!Array.isArray(payload.issues)) throw new Error("Jira returned an incomplete result.");
    const result = await cacheJiraResult(payload);
    if (payload.tagsMigrated !== true) await initializeJiraTags();
    const areaSync = payload.areasMigrated === true ? areaSyncInfo(payload) : (await initializeJiraAreas()).sync;
    const board = options.includeBoard === true ? await readBoardSnapshot(await ensureTaskSchema(), areaSync) : undefined;
    const { connected, connectionError, message, phase, paused, hasCredential, credentialSource, queue } = payload;
    return Response.json({ ...result, board, connected, connectionError, message, phase, paused, hasCredential, credentialSource, queue });
  } catch (error) { return errorResponse(error, "Unable to sync Jira."); }
}
