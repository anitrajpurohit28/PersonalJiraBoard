import { configuredCloudId, configuredSite, settings } from "../config/settings.mjs";
import { inheritedPriority, jiraError } from "../lib/jira-fields.mjs";

const openStatus = { id: "local-open", name: "Inbox", category: "new" };
const doneStatus = { id: "local-done", name: "Done", category: "done" };
const priorities = ["High", "Medium", "Low"].map((name) => ({ id: `local-${name.toLowerCase()}`, name }));

// A fresh installation can create and edit drafts without a Jira connection.
// These identifiers are replaced with real Jira metadata before replay.
export function localDraftWorkspace() {
  const identity = { accountId: "local-board", emailAddress: settings.email, displayName: "You" };
  const project = { id: "local-board", key: "LOCAL", name: "Local workspace" };
  const projects = [project];
  const issueTypes = [
    { id: "local-task", name: "Task", subtask: false },
    { id: "local-subtask", name: "Subtask", subtask: true },
  ];
  const field = (fieldId, name, type, extra = {}) => ({
    fieldId, name, schema: { type }, required: false, hasDefaultValue: false, allowedValues: [], ...extra,
  });
  const fields = [
    field("summary", "Title", "string", { required: true }),
    field("description", "Description", "string"),
    field("priority", "Priority", "priority", { allowedValues: priorities, hasDefaultValue: true, defaultValue: priorities[1] }),
    field("duedate", "Due date", "date"),
    field("labels", "Labels", "array", { schema: { type: "array", items: "string" } }),
  ];
  const statuses = [openStatus, doneStatus];
  const metadata = {
    projects, priorities, statuses,
    columns: statuses.map((status) => ({ id: status.id, name: status.name, done: status.category === "done", statuses: [status] })),
  };
  return {
    profile: {
      localDraft: true, identity, metadata, cloudId: configuredCloudId,
      // The cache uses the configured site as an account identifier. Draft keys
      // have no web URL, and this origin is never used to make a request.
      baseUrl: configuredSite || "https://local-mode.atlassian.net",
    },
    createContexts: Object.fromEntries(issueTypes.map((issueType) => [`${project.id}:${issueType.id}`, {
      project, projects, issueType, issueTypes, accountId: identity.accountId,
      fields: issueType.subtask ? [...fields, field("parent", "Parent issue", "issuelink", { required: true })] : fields,
    }])),
  };
}

export function prepareLocalDraftsForJira(queue, profile, createContexts, makeOperation) {
  const contexts = Object.values(createContexts);
  const rootContext = contexts.find((context) => !context.issueType.subtask);
  const childContext = contexts.find((context) => context.project.id === rootContext?.project.id && context.issueType.subtask);
  const columns = profile.metadata.columns || [];
  const statuses = columns.length ? columns.flatMap((column) => column.statuses) : profile.metadata.statuses || [];
  const asJiraStatus = (status) => {
    if (!status) return status;
    const category = status.id === doneStatus.id ? "done" : "new";
    const match = statuses.find((entry) => entry.category === category) || (category === "new" ? statuses.find((entry) => entry.category !== "done") : null);
    if (!match) throw jiraError(`Jira has no ${category === "done" ? "Done" : "open"} status for the saved drafts. Your work is still saved on this device.`, 409);
    return { id: match.id, name: match.name, statusCategory: { key: match.category } };
  };
  function priorityFor(value, context, required = false) {
    if (!value) return value;
    const name = priorities.find(({ id }) => id === (value.id ?? value))?.name;
    if (!name) return value;
    const field = context.fields.find((field) => field.fieldId === "priority");
    const allowed = field?.allowedValues?.length ? field.allowedValues : profile.metadata.priorities || [];
    const id = inheritedPriority(allowed, { name });
    if (required && (!field || !id)) throw jiraError(`Jira does not support ${name} priority for ${context.issueType.name}. Your work is still saved on this device.`, 409);
    return id ? { id, name } : value;
  }
  const contextByKey = new Map();
  return queue.flatMap((entry) => {
    const op = structuredClone(entry);
    if (op.type === "create") {
      const context = op.draft.fields.issuetype.subtask ? childContext : rootContext;
      if (!context) throw jiraError("Jira needs a matching Task or Subtask type before it can sync the local drafts.", 409);
      contextByKey.set(op.key, context);
      op.payload.projectId = context.project.id;
      op.payload.issueTypeId = context.issueType.id;
      const input = op.payload.fields;
      if (input.priority) input.priority = priorityFor(input.priority, context, true).id;
      const labels = input.labels || [];
      const applyLabelsLater = !context.fields.some((field) => field.fieldId === "labels");
      if (applyLabelsLater) delete input.labels;
      for (const field of ["description", "duedate"]) {
        if (!input[field] && !context.fields.some((entry) => entry.fieldId === field)) delete input[field];
      }
      Object.assign(op.draft.fields, {
        project: context.project, issuetype: context.issueType, assignee: profile.identity, reporter: profile.identity,
        priority: priorityFor(op.draft.fields.priority, context),
        status: asJiraStatus(op.draft.fields.status),
      });
      return applyLabelsLater && labels.length ? [op, makeOperation("labels", op.key, { add: labels, remove: [] })] : [op];
    }
    if (op.type === "update") {
      const context = contextByKey.get(op.key);
      if (!context) throw jiraError("A saved draft could not be matched to its creation request.", 409);
      if (op.payload.fields.priority) {
        op.prepared.priority = priorityFor(op.prepared.priority, context, true);
        op.payload.fields.priority = op.prepared.priority.id;
      }
      op.base.priority = priorityFor(op.base.priority, context);
      op.base.status = asJiraStatus(op.base.status);
      const target = op.payload.targetStatusId || op.payload.targetColumnId;
      if (target === openStatus.id || target === doneStatus.id) {
        op.payload.action = target === doneStatus.id ? "done" : "restore";
        delete op.payload.targetStatusId;
        delete op.payload.targetColumnId;
      }
      if (op.payload.action === "done") asJiraStatus(doneStatus);
    }
    return [op];
  });
}
