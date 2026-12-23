import { createDueOccurrences } from "../../../../db/task-occurrences";
import { assertLocalMutation, errorResponse } from "../../../../lib/local-request";

export async function POST(request: Request) {
  try {
    assertLocalMutation(request);
    return Response.json(await createDueOccurrences());
  } catch (error) { return errorResponse(error, "Unable to create the next recurring task."); }
}
