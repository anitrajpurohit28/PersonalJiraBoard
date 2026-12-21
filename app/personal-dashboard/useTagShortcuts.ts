"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { boardTagShortcut, isBoardControlKey, tagForShortcut, type TaskTag } from "../../lib/task-tags";

type TagBridge = {
  webkit?: { messageHandlers?: { taskTagShortcuts?: { postMessage: (keys: string[]) => void } } };
  chrome?: { webview?: { postMessage: (message: { type: string; keys: string[] }) => void } };
};
export function useTagShortcuts(tags: TaskTag[], enabled: boolean, onShortcut: (id: string) => void, scope: "task" | "board" = "task") {
  const act = useRef(onShortcut);
  useLayoutEffect(() => { act.current = onShortcut; }, [onShortcut]);
  useEffect(() => {
    if (!enabled) return;
    const bindings = scope === "board" ? tags.filter(boardTagShortcut) : tags;
    const keys = bindings.flatMap((tag) => tag.shortcut ? [tag.shortcut] : []);
    if (!keys.length) return;

    const host = window as Window & TagBridge;
    const register = (keys: string[]) => {
      host.webkit?.messageHandlers?.taskTagShortcuts?.postMessage(keys);
      host.chrome?.webview?.postMessage({ type: "task-tag-shortcuts", keys });
    };
    const canHandle = () => scope !== "board" || !document.querySelector("dialog[open]");
    register(scope === "board" && host.chrome?.webview ? keys.filter((key) => !isBoardControlKey(key)) : keys);
    function keydown(event: KeyboardEvent) {
      if (scope === "board" && event.ctrlKey && isBoardControlKey(event.key)) return;
      const tag = tagForShortcut(bindings, event);
      if (!tag || event.defaultPrevented || !canHandle()) return;
      event.preventDefault(); event.stopImmediatePropagation(); act.current(tag.id);
    }
    function nativeShortcut(event: Event) {
      const key = (event as CustomEvent<unknown>).detail;
      if (typeof key !== "string" || !canHandle()) return;
      const tag = tagForShortcut(bindings, { key, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false });
      if (tag) act.current(tag.id);
    }
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("task-board-tag-shortcut", nativeShortcut);
    return () => {
      register([]);
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("task-board-tag-shortcut", nativeShortcut);
    };
  }, [tags, enabled, scope]);
}
