"use client";

import { createContext, useContext, type ComponentPropsWithoutRef } from "react";

export const JiraWebAccess = createContext(false);

export function JiraExternalLink(props: ComponentPropsWithoutRef<"a">) {
  const canOpenJira = useContext(JiraWebAccess);
  return canOpenJira && props.href ? <a {...props} target="_blank" rel="noreferrer" /> : null;
}

export function JiraTaskLink({ jiraKey, onOpen, disabled = false }: { jiraKey: string; onOpen?: () => void; disabled?: boolean }) {
  const label = jiraKey.startsWith("local:") ? "Pending task" : jiraKey;
  return onOpen ? <button type="button" className="jira-task-link" title={`Open ${label} in this app`} disabled={disabled} onClick={onOpen}>{label}</button> : <span className="jira-task-key">{label}</span>;
}

export function WebJiraLink({ jiraKey, href }: { jiraKey: string; href?: string }) {
  return <JiraExternalLink className="web-jira-link" href={href} aria-label={`WebJira: ${jiraKey}`} title={`Open ${jiraKey} in Jira on the web`}>WebJira ↗</JiraExternalLink>;
}
