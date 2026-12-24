"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

export const googleCalendarUrl = "https://calendar.google.com/";

const steps = [
  {
    title: "Enable the Calendar API",
    link: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
    linkText: "Open Calendar API",
    instructions: <>
      <ol>
        <li>Sign in to Google Cloud and select your project at the top of the page. Use the same project for the service account in the next step.</li>
        <li>Click <strong>Enable</strong> on the Google Calendar API page. If the page shows <strong>Manage</strong>, the API is already enabled.</li>
      </ol>
      <p className="muted">Need a project? <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Open the project form</a>, enter a project name, and click <strong>Create</strong>. Then reopen the Calendar API link above and select the new project.</p>
    </>,
  },
  {
    title: "Download a JSON key",
    link: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    linkText: "Open Service Accounts",
    instructions: <>
      <ol>
        <li>Select the project you used in step 1. If your account is already listed, click its email. Otherwise, click <strong>Create service account</strong>, enter a name, and click <strong>Done</strong>. Leave the optional Cloud roles blank. You’ll give it calendar access in step 4.</li>
        <li>Open the service account’s <strong>Keys</strong> tab. Choose <strong>Add key → Create new key → JSON → Create</strong> to download the key file.</li>
        <li>Keep that file private. Copy the account’s email ending in <code>.iam.gserviceaccount.com</code> for the sharing step.</li>
      </ol>
      <p className="muted"><strong>Add key missing or blocked?</strong> Ask your Google Cloud administrator to check your key-creation permissions or project policy. <a href="https://docs.cloud.google.com/iam/docs/keys-create-delete" target="_blank" rel="noreferrer">Google’s key setup help</a></p>
    </>,
  },
  {
    title: "Create a calendar",
    link: "https://calendar.google.com/calendar/r/settings/createcalendar",
    linkText: "Create a Google calendar",
    instructions: <>
      <ol>
        <li>Open the link using the Google account where you want to see scheduled tasks.</li>
        <li>Name the calendar <strong>Personal Jira Board</strong> and click <strong>Create calendar</strong>. If you already have a calendar for these tasks, you can use it in the next step.</li>
      </ol>
    </>,
  },
  {
    title: "Share it and copy the Calendar ID",
    link: "https://calendar.google.com/calendar/r/settings",
    linkText: "Open Google Calendar settings",
    instructions: <ol>
      <li>On the left, under <strong>Settings for my calendars</strong>, select the calendar you created.</li>
      <li>Under <strong>Shared with</strong> or <strong>Share with specific people or groups</strong>, click <strong>Add people and groups</strong>. Paste the service account email from step 2. Choose <strong>Make changes to events</strong> (also shown as <strong>Make changes and see event details</strong>) and click <strong>Send</strong>.</li>
      <li>Go to <strong>Integrate calendar</strong> for that same calendar. Copy the full <strong>Calendar ID</strong> for the next step. A separate calendar’s ID usually ends in <code>@group.calendar.google.com</code>.</li>
    </ol>,
  },
];

const importStep = steps.length;

export function GoogleCalendarSetup({ busy, replacing, onImport, onCancelReplacement }: {
  busy: boolean;
  replacing: boolean;
  onImport: (file: File, calendarId: string) => Promise<void>;
  onCancelReplacement: () => void;
}) {
  const [step, setStep] = useState(replacing ? importStep : 0);
  const [file, setFile] = useState<File | null>(null);
  const [calendarId, setCalendarId] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const formId = useId();
  const calendarIdHint = useId();
  const current = steps[step];
  const importing = step === importStep;

  useEffect(() => {
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [step]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (importing && !busy && file) void onImport(file, calendarId);
  }

  return <section className="google-calendar-setup" aria-label="Connect Google Calendar">
    <p className="google-setup-progress muted">Step {step + 1} of {importStep + 1}</p>
    <h3 tabIndex={-1} ref={heading}>{current?.title ?? "Import your credentials"}</h3>
    {current ? <>
      <a className="google-setup-link" href={current.link} target="_blank" rel="noreferrer">{current.linkText}</a>
      <div className="google-setup-directions">{current.instructions}</div>
    </> : null}
    <form id={formId} hidden={!importing} onSubmit={submit}>
      <p>Use the JSON file downloaded in step 2 and the Calendar ID copied in step 4. Importing checks write access and starts syncing scheduled tasks to that calendar.</p>
      <label>Google credentials JSON<input type="file" accept=".json,application/json" required disabled={busy}
        onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
      <label>Calendar ID for a service account
        <input type="text" value={calendarId} maxLength={254} autoComplete="off" disabled={busy}
          placeholder="e.g. example@group.calendar.google.com" aria-describedby={calendarIdHint}
          onChange={(event) => setCalendarId(event.target.value)} />
      </label>
      <p id={calendarIdHint} className="google-setup-note muted">Leave this blank if the JSON includes the Calendar ID or if you’re importing an already-authorized user JSON.</p>
    </form>
    <div className="form-actions google-setup-actions">
      {step === 0 ? <button type="button" onClick={() => setStep(importStep)}>Skip to import</button>
        : <button type="button" disabled={busy} onClick={() => setStep(step - 1)}>Back</button>}
      {importing
        ? <button type="submit" form={formId} className="primary" disabled={busy || !file}>{busy ? "Connecting…" : "Import and sync"}</button>
        : <button type="button" className="primary" onClick={(event) => {
          // Changing this control to a submit button must not submit the current click.
          event.preventDefault();
          setStep(step + 1);
        }}>Next</button>}
    </div>
    {importing || replacing ? <div className="item-actions google-setup-secondary">
      {importing ? <button type="button" disabled={busy} onClick={() => setStep(0)}>Start from step 1</button> : null}
      {replacing ? <button type="button" disabled={busy} onClick={onCancelReplacement}>Cancel replacement</button> : null}
    </div> : null}
  </section>;
}
