import { undoBoardAction } from "../../../../db/board-undo";
import { ensureTaskSchema } from "../../../../db/tasks";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";
import { boardUndoExpired, readBoardUndo } from "../../../../lib/board-undo.mjs";
import { requestJiraHelper } from "../../../../lib/jira-helper";
import { cacheJiraResult } from "../../../../lib/jira-result";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const undo = readBoardUndo(await request.json());
    if (!undo) throw boardUndoExpired();
    const keptNewer = await undoBoardAction(await ensureTaskSchema(), undo, async () => {
      await cacheJiraResult(await requestJiraHelper("undo-board-action", "POST", { undo }), { complete: false });
    });
    return Response.json({ ok: true, warning: keptNewer ? "Some items changed again. Their newer changes were kept." : undefined });
  } catch (error) { return errorResponse(error, "Unable to undo this action."); }
}
