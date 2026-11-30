export const BOARD_UNDO_MS = 15000;

/**
 * @typedef {{ id: string, expiresAt: number }} BoardUndo
 */

/** @param {unknown} value @param {number} now @returns {BoardUndo | undefined} */
export function readBoardUndo(value, now = Date.now()) {
  if (value === undefined || value === null) return;
  const { id, expiresAt } = /** @type {Partial<BoardUndo>} */ (value);
  if (typeof id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)
    || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt > now + BOARD_UNDO_MS) {
    throw Object.assign(new Error("The undo request is invalid."), { status: 400 });
  }
  if (expiresAt > now) return { id, expiresAt };
}

export function boardUndoExpired() {
  return Object.assign(new Error("The undo period has ended."), { status: 409 });
}
