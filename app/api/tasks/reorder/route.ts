import { ensureTaskSchema } from "../../../../db/tasks";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";
import { parseTaskOrder, taskOrderStatements } from "../../../../lib/task-order";
import { readBoardUndo } from "../../../../lib/board-undo.mjs";
import { recordBoardUndo } from "../../../../db/board-undo";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    const payload = await request.json();
    let order;
    try { order = parseTaskOrder(payload); }
    catch { return Response.json({ error: "The card order is invalid." }, { status: 400 }); }
    const { ids, parentKey } = order;
    const undo = readBoardUndo(payload.undo);
    const d1 = await ensureTaskSchema();
    const result = await d1.prepare("SELECT id, jira_parent_key, archived, manual_order FROM tasks WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(ids)).all<{ id: number; jira_parent_key: string | null; archived: number; manual_order: number | null }>();
    if (result.results.length !== ids.length || result.results.some((row) => row.jira_parent_key !== parentKey || (parentKey === null && row.archived))) {
      return Response.json({ error: "The board changed while you were dragging. Try again." }, { status: 409 });
    }
    // Ordering belongs to this app and works offline for both Jira and local tasks.
    // Status changes go through the normal workflow endpoint before ordering.
    const positions = new Map(ids.map((id, index) => [id, index]));
    const receipt = recordBoardUndo(d1, undo, result.results.flatMap((row) => {
      const next = positions.get(row.id)!;
      return row.manual_order === next ? [] : [{ kind: "order", id: row.id, previous: row.manual_order, next }];
    }));
    await d1.batch([...taskOrderStatements(ids).map(({ sql, params }) => d1.prepare(sql).bind(...params)), ...receipt]);
    return Response.json({ ok: true, undo: receipt.length ? undo : undefined });
  } catch (error) { return errorResponse(error, "Unable to save the card order."); }
}
