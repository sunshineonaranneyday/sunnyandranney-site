import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { toast } from '@/lib/admin/shell';
import {
  DAY_NAMES,
  appleBusinessLink,
  formatEasternWhen,
  isValidCalendarDate,
  timeError,
  upcomingHolidayPresets,
} from '@/lib/store-hours/helpers.mjs';

export interface WeekdayHours {
  day: number;
  closed: boolean;
  open: string;
  close: string;
}

export interface HolidayHours {
  date: string;
  label: string;
  closed: boolean;
  open: string;
  close: string;
}

export interface HoursSnapshot {
  regular: WeekdayHours[];
  holidays: HolidayHours[];
}

export interface GoogleConflict {
  differences: string[];
  remote: HoursSnapshot;
}

export interface GoogleLocationChoice {
  name: string;
  title: string;
  address: string;
}

export interface HoursResponse {
  settings: {
    set: boolean;
    regular: WeekdayHours[];
    holidays: HolidayHours[];
    set_by: string | null;
    set_at: string | null;
    hash: string;
  };
  seeded_from_google?: boolean;
  google: {
    configured: boolean;
    live: boolean;
    ready: boolean;
    can_connect?: boolean;
    source?: 'env' | 'oauth' | null;
    needs_location?: boolean;
    account_email?: string | null;
    location_title?: string | null;
    location_address?: string | null;
    connected_at?: string | null;
    connected_by?: string | null;
    available_locations?: GoogleLocationChoice[];
    missing: string[];
    synced: boolean;
    synced_at: string | null;
    error: string | null;
    skipped_reason: 'not_configured' | 'copy_database' | null;
    conflict: GoogleConflict | null;
    remote: HoursSnapshot | null;
  };
  apple: {
    url: string | null;
    open_url: string;
    synced: boolean;
    needs_update: boolean;
    marked_at: string | null;
    marked_by: string | null;
    changes: string[];
    checklist_text: string;
  };
  google_pushed?: boolean;
  price_book?: { updated: boolean; version?: string; error?: string };
}

export interface AppProps {
  initial: HoursResponse | null;
  problem: string;
  today: string;
  isOwner: boolean;
}

interface HolidayRow {
  id: string;
  date: string;
  label: string;
  mode: 'unset' | 'closed' | 'hours';
  open: string;
  close: string;
  touched: boolean;
}

let nextSeq = 1;
const makeRowId = () => `sh-row-${nextSeq++}`;

function toRows(holidays: HolidayHours[]): HolidayRow[] {
  return holidays.map((h) => ({
    id: makeRowId(),
    date: h.date,
    label: h.label,
    mode: h.closed ? 'closed' : 'hours',
    open: h.open,
    close: h.close,
    touched: true,
  }));
}

function serializeForm(regular: WeekdayHours[], holidays: HolidayRow[], appleUrl: string): string {
  return JSON.stringify({
    regular: [...regular]
      .sort((a, b) => a.day - b.day)
      .map((d) => ({ day: d.day, closed: d.closed, open: d.open, close: d.close })),
    holidays: holidays.map((h) => ({
      date: h.date,
      label: h.label.trim(),
      mode: h.mode,
      open: h.open,
      close: h.close,
    })),
    apple_url: appleUrl.trim(),
  });
}

async function callApi<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(path, {
    ...(body !== undefined
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    throw new Error(data.error ?? data.message ?? `Server answered ${res.status}`);
  }
  return data as T;
}

export default function StoreHoursApp({ initial, problem, today, isOwner }: AppProps) {
  const initRegular = initial?.settings.regular ?? [];
  const initRows = initial ? toRows(initial.settings.holidays) : [];
  const initUrl = initial?.apple.url ?? '';

  const [data, setData] = useState<HoursResponse | null>(initial);
  const [regular, setRegular] = useState<WeekdayHours[]>(initRegular);
  const [holidays, setHolidays] = useState<HolidayRow[]>(initRows);
  const [appleUrl, setAppleUrl] = useState(initUrl);
  const [savedSig, setSavedSig] = useState(() => serializeForm(initRegular, initRows, initUrl));
  const [seenGoogleHash, setSeenGoogleHash] = useState<string | null>(
    initial?.seeded_from_google ? initial.settings.hash : null,
  );
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [showAllHours, setShowAllHours] = useState(false);

  const [saving, setSaving] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [markingApple, setMarkingApple] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [disconnectingGoogle, setDisconnectingGoogle] = useState(false);
  const [pickingLocation, setPickingLocation] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [oauthBanner, setOauthBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const dateRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const addHolidayBtnRef = useRef<HTMLButtonElement | null>(null);
  const presets = useMemo(() => upcomingHolidayPresets(today), [today]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const googleStatus = url.searchParams.get('google');
    const googleErr = url.searchParams.get('google_error');
    if (!googleStatus && !googleErr) return;

    if (googleErr) {
      setOauthBanner({ kind: 'error', text: googleErr });
      toast(googleErr, 'error');
    } else if (googleStatus === 'connected') {
      const msg = 'Connected to Google Business Profile. Every save will update Google automatically.';
      setOauthBanner({ kind: 'ok', text: msg });
      toast('Connected to Google Business Profile.');
    } else if (googleStatus === 'pick_location') {
      const msg = 'Google signed in. Choose the Sunny & Ranney listing below to finish connecting.';
      setOauthBanner({ kind: 'ok', text: msg });
    }

    url.searchParams.delete('google');
    url.searchParams.delete('google_error');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  if (!data) {
    return (
      <div>
        <div class="page-header">
          <div>
            <h1>Store hours</h1>
            <p class="muted">109 Oak Street, Roswell, GA</p>
          </div>
        </div>
        <div class="card sh-alert sh-alert-error" role="alert">
          {problem || 'Store hours couldn’t be read right now.'}
        </div>
      </div>
    );
  }

  const loadFull = (answer: HoursResponse) => {
    const rows = toRows(answer.settings.holidays);
    const url = answer.apple.url ?? '';
    setData(answer);
    setRegular(answer.settings.regular);
    setHolidays(rows);
    setAppleUrl(url);
    setSavedSig(serializeForm(answer.settings.regular, rows, url));
    setAttemptedSave(false);
    if (answer.seeded_from_google) {
      setSeenGoogleHash(answer.settings.hash);
    } else if (answer.google.synced) {
      setSeenGoogleHash(null);
    }
  };

  const applyStatusOnly = (answer: HoursResponse) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            settings: {
              ...prev.settings,
              hash: answer.settings.hash,
              set: answer.settings.set,
              set_by: answer.settings.set_by,
              set_at: answer.settings.set_at,
            },
            google: answer.google,
            apple: answer.apple,
            google_pushed: answer.google_pushed,
          }
        : answer,
    );
  };

  const updateDay = (day: number, part: Partial<WeekdayHours>) =>
    setRegular((all) => all.map((d) => (d.day === day ? { ...d, ...part } : d)));

  const updateHoliday = (id: string, part: Partial<HolidayRow>) =>
    setHolidays((all) => all.map((h) => (h.id === id ? { ...h, ...part, touched: true } : h)));

  const removeHoliday = (index: number) => {
    const remaining = holidays.filter((_, n) => n !== index);
    setHolidays(remaining);
    const nextRow = remaining[index] ?? remaining[index - 1];
    requestAnimationFrame(() => {
      if (nextRow) dateRefs.current.get(nextRow.id)?.focus();
      else addHolidayBtnRef.current?.focus();
    });
  };

  const holidayDateCounts = new Map<string, number>();
  for (const h of holidays) {
    if (h.date) holidayDateCounts.set(h.date, (holidayDateCounts.get(h.date) ?? 0) + 1);
  }

  const allDaysClosed = regular.length === 7 && regular.every((d) => d.closed);
  const regularErr = (d: WeekdayHours) => (d.closed ? null : timeError(d.open, d.close));
  const holidayDateErr = (h: HolidayRow) => {
    if (!h.date) return 'Pick a date.';
    if (!isValidCalendarDate(h.date)) return 'Enter a valid date.';
    if ((holidayDateCounts.get(h.date) ?? 0) > 1) return 'This date is already listed.';
    return null;
  };
  const holidayModeErr = (h: HolidayRow) => (h.mode === 'unset' ? 'Choose Closed or Special hours.' : null);
  const holidayTimeErr = (h: HolidayRow) => (h.mode === 'hours' ? timeError(h.open, h.close) : null);

  const trimmedAppleUrl = appleUrl.trim();
  const badAppleUrl = trimmedAppleUrl.length > 0 && appleBusinessLink(trimmedAppleUrl) === null;

  const hasValidationErrors =
    regular.length !== 7 ||
    allDaysClosed ||
    regular.some((d) => regularErr(d) !== null) ||
    holidays.some((h) => holidayDateErr(h) !== null || holidayModeErr(h) !== null || holidayTimeErr(h) !== null) ||
    badAppleUrl;

  const currentSig = serializeForm(regular, holidays, appleUrl);
  const dirty = currentSig !== savedSig;
  const busy = saving || syncingGoogle || markingApple || connectingGoogle || disconnectingGoogle || pickingLocation;

  const save = async (confirmOverwriteGoogle = false) => {
    setAttemptedSave(true);
    if (hasValidationErrors) return;
    setSaving(true);
    try {
      const payload = {
        regular: regular.map((d) => ({ day: d.day, closed: d.closed, open: d.open, close: d.close })),
        holidays: holidays.map((h) => ({
          date: h.date,
          label: h.label.trim(),
          closed: h.mode === 'closed',
          open: h.open,
          close: h.close,
        })),
        apple_url: trimmedAppleUrl || null,
        ...(seenGoogleHash ? { seen_google_hash: seenGoogleHash } : {}),
        ...(confirmOverwriteGoogle ? { confirm_overwrite_google: true } : {}),
      };
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/', payload);
      loadFull(answer);
      const pbWarn = answer.price_book && !answer.price_book.updated ? ' Registers could not refresh yet.' : '';
      if (answer.google.conflict) {
        toast('Saved here, but Google has different hours. Check Google below before replacing them.', 'error');
      } else if (answer.google_pushed) {
        toast(`Saved and pushed to Google. Registers update within a minute.${pbWarn}`);
      } else if (answer.google.error) {
        toast(`Saved, but Google did not update: ${answer.google.error}${pbWarn}`, 'error');
      } else {
        toast(`Saved. Registers update within a minute. Google and the website still show the old hours.${pbWarn}`);
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const pushGoogleNow = async (confirmOverwriteGoogle = false) => {
    if (dirty || busy || !data.settings.set) return;
    setSyncingGoogle(true);
    try {
      const answer = await callApi<HoursResponse>(
        '/api/admin/store-hours/sync-google/',
        confirmOverwriteGoogle ? { confirm_overwrite_google: true } : {},
      );
      applyStatusOnly(answer);
      if (answer.google.conflict) {
        toast('Google has different hours. Review the differences before replacing them.', 'error');
      } else if (answer.google_pushed) {
        toast('Pushed store hours to Google Business Profile.');
      } else if (answer.google.error) {
        toast(answer.google.error, 'error');
      } else if (!answer.google.configured) {
        toast('Google is not connected yet.', 'error');
      } else {
        toast('This is a test copy, so Google is not changed.', 'error');
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSyncingGoogle(false);
    }
  };

  const loadRemoteGoogleHours = () => {
    const remote = data.google.conflict?.remote;
    if (!remote) return;
    setRegular(remote.regular);
    setHolidays(toRows(remote.holidays));
    setAttemptedSave(false);
    setData((prev) => (prev ? { ...prev, google: { ...prev.google, conflict: null } } : prev));
    toast('Loaded Google’s current hours into the form. Review and click Save to keep them.');
  };

  const markAppleUpdated = async () => {
    if (dirty || busy || !data.settings.set) return;
    setMarkingApple(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/apple-synced/', {
        expected_hash: data.settings.hash,
        ...(badAppleUrl ? {} : { apple_url: trimmedAppleUrl || null }),
      });
      applyStatusOnly(answer);
      toast('Marked Apple Business Connect as up to date.');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setMarkingApple(false);
    }
  };

  const copyForApple = async () => {
    if (dirty || busy) return;
    try {
      await navigator.clipboard.writeText(data.apple.checklist_text);
      toast('Copied store hours for Apple Business.');
    } catch {
      setShowAllHours(true);
      toast('Could not copy automatically. Select and copy the hours box below.', 'error');
    }
  };

  const connectGoogle = async () => {
    if (!isOwner || busy) return;
    setConnectingGoogle(true);
    try {
      const started = await callApi<{ authorize_url: string }>('/api/admin/store-hours/google/connect/', {});
      window.location.assign(started.authorize_url);
    } catch (err) {
      toast((err as Error).message, 'error');
      setConnectingGoogle(false);
    }
  };

  const pickGoogleLocation = async (locationName: string) => {
    if (!isOwner || busy) return;
    setPickingLocation(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/google/location/', {
        location_name: locationName,
      });
      applyStatusOnly(answer);
      setOauthBanner({ kind: 'ok', text: 'Google location selected. Every save will update Google automatically.' });
      toast('Connected Google Business Profile location.');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setPickingLocation(false);
    }
  };

  const disconnectGoogle = async () => {
    if (!isOwner || busy) return;
    setDisconnectingGoogle(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/google/disconnect/', {});
      applyStatusOnly(answer);
      setConfirmDisconnect(false);
      setOauthBanner(null);
      toast('Disconnected Google Business Profile.');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setDisconnectingGoogle(false);
    }
  };

  const googleBadge = (() => {
    if (data.google.conflict) return { cls: 'badge badge-warn', label: 'Google has other hours' };
    if (data.google.needs_location) return { cls: 'badge badge-warn', label: 'Pick Google location' };
    if (data.google.error) return { cls: 'badge badge-alert', label: 'Google error' };
    if (data.google.synced) return { cls: 'badge badge-approved', label: 'Google synced' };
    if (!data.google.configured) return { cls: 'badge', label: 'Google not connected' };
    if (!data.google.live) return { cls: 'badge badge-warn', label: 'Google off (test copy)' };
    return { cls: 'badge badge-warn', label: 'Google needs push' };
  })();

  const appleBadge = data.apple.synced
    ? { cls: 'badge badge-approved', label: 'Apple up to date' }
    : data.apple.needs_update
      ? { cls: 'badge badge-warn', label: 'Apple needs update' }
      : { cls: 'badge', label: 'Apple not confirmed' };

  const existingDates = new Set(holidays.map((h) => h.date));
  const availablePresets = presets.filter((p) => !existingDates.has(p.date));
  const openAppleHref = !badAppleUrl && trimmedAppleUrl ? trimmedAppleUrl : data.apple.open_url;
  const appleDisabledReason = !data.settings.set
    ? 'Save hours first.'
    : dirty
      ? 'Save your changes first.'
      : null;

  return (
    <div class="sh-page">
      <div class="page-header">
        <div>
          <h1>Store hours</h1>
          <p class="muted">
            {data.settings.set
              ? `Saved by ${data.settings.set_by ?? 'staff'}${data.settings.set_at ? `, ${formatEasternWhen(data.settings.set_at)}` : ''}.`
              : data.seeded_from_google
                ? 'Loaded from your current Google listing. Save here to manage hours from Admin.'
                : 'Using default store hours until saved here. Saving updates POS registers, pickup notices, and Google when connected.'}
          </p>
        </div>
        <div class="page-actions">
          <span class={googleBadge.cls}>{googleBadge.label}</span>
          <span class={appleBadge.cls}>{appleBadge.label}</span>
        </div>
      </div>

      {/* Weekly hours */}
      <section class="card">
        <div class="sh-section-head">
          <h2>Weekly hours</h2>
          <p class="muted">Regular opening hours for 109 Oak Street, Roswell, GA (Eastern Time).</p>
        </div>

        <div class="sh-days">
          {regular.map((d) => {
            const err = regularErr(d);
            return (
              <div key={d.day} class="sh-day-block">
                <div class="sh-day-row">
                  <div class="sh-day-left">
                    <span class="sh-day-name">{DAY_NAMES[d.day]}</span>
                    <label class="check sh-closed-check">
                      <input
                        type="checkbox"
                        checked={d.closed}
                        onChange={(e) => updateDay(d.day, { closed: (e.currentTarget as HTMLInputElement).checked })}
                      />
                      Closed
                    </label>
                  </div>
                  <div class="sh-time-pair">
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[d.day]} open`}
                      aria-invalid={err !== null}
                      disabled={d.closed}
                      value={d.open}
                      onInput={(e) => updateDay(d.day, { open: (e.currentTarget as HTMLInputElement).value })}
                    />
                    <span class="muted">to</span>
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[d.day]} close`}
                      aria-invalid={err !== null}
                      disabled={d.closed}
                      value={d.close}
                      onInput={(e) => updateDay(d.day, { close: (e.currentTarget as HTMLInputElement).value })}
                    />
                  </div>
                </div>
                {err && (
                  <p class="sh-error" role="alert">
                    {DAY_NAMES[d.day]}: {err}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {allDaysClosed && (
          <div class="sh-alert sh-alert-error" role="alert">
            Keep at least one day of the week open.
          </div>
        )}
      </section>

      {/* Holiday and special hours */}
      <section class="card">
        <div class="sh-section-head">
          <h2>Holiday and special hours</h2>
          <p class="muted">
            Date-specific closures or shortened days. Upcoming dates push to Google automatically. Registers use your weekly hours and do not read special holiday dates yet.
          </p>
        </div>

        {holidays.length === 0 ? (
          <p class="muted sh-empty">No holiday or special dates added yet.</p>
        ) : (
          <div class="sh-holidays">
            {holidays.map((h, i) => {
              const showErr = h.touched || attemptedSave;
              const dateErr = showErr ? holidayDateErr(h) : null;
              const modeErr = showErr ? holidayModeErr(h) : null;
              const tErr = showErr ? holidayTimeErr(h) : null;
              const isPast = /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.date < today;
              const removeName = h.label.trim() || h.date || `special date ${i + 1}`;

              return (
                <div key={h.id} class="sh-holiday-item">
                  <div class="sh-holiday-row">
                    <input
                      ref={(el) => {
                        if (el) dateRefs.current.set(h.id, el);
                        else dateRefs.current.delete(h.id);
                      }}
                      type="date"
                      class="sh-date-input"
                      aria-label={`Special date ${i + 1}`}
                      aria-invalid={dateErr !== null}
                      value={h.date}
                      onInput={(e) => updateHoliday(h.id, { date: (e.currentTarget as HTMLInputElement).value })}
                    />
                    <input
                      type="text"
                      class="sh-label-input"
                      aria-label={`Holiday name ${i + 1}`}
                      placeholder="Thanksgiving, Christmas Eve..."
                      value={h.label}
                      onInput={(e) => updateHoliday(h.id, { label: (e.currentTarget as HTMLInputElement).value })}
                    />
                    <div class="sh-mode-group" role="group" aria-label={`Status for ${removeName}`}>
                      <button
                        type="button"
                        class={`btn btn-small ${h.mode === 'closed' ? 'btn-dark' : ''}`}
                        aria-pressed={h.mode === 'closed'}
                        onClick={() => updateHoliday(h.id, { mode: 'closed' })}
                      >
                        Closed
                      </button>
                      <button
                        type="button"
                        class={`btn btn-small ${h.mode === 'hours' ? 'btn-dark' : ''}`}
                        aria-pressed={h.mode === 'hours'}
                        onClick={() => updateHoliday(h.id, { mode: 'hours' })}
                      >
                        Special hours
                      </button>
                    </div>
                    {h.mode === 'hours' && (
                      <div class="sh-time-pair">
                        <input
                          type="time"
                          aria-label={`Open time for ${removeName}`}
                          aria-invalid={tErr !== null}
                          value={h.open}
                          onInput={(e) => updateHoliday(h.id, { open: (e.currentTarget as HTMLInputElement).value })}
                        />
                        <span class="muted">to</span>
                        <input
                          type="time"
                          aria-label={`Close time for ${removeName}`}
                          aria-invalid={tErr !== null}
                          value={h.close}
                          onInput={(e) => updateHoliday(h.id, { close: (e.currentTarget as HTMLInputElement).value })}
                        />
                      </div>
                    )}
                    {isPast && <span class="badge">Past</span>}
                    <button
                      type="button"
                      class="btn btn-small btn-ghost btn-danger"
                      aria-label={`Remove ${removeName}`}
                      onClick={() => removeHoliday(i)}
                    >
                      Remove
                    </button>
                  </div>
                  {(dateErr || modeErr || tErr) && (
                    <p class="sh-error" role="alert">
                      {[dateErr, modeErr, tErr].filter(Boolean).join(' ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div class="sh-presets">
          <button
            ref={addHolidayBtnRef}
            type="button"
            class="btn btn-small"
            onClick={() => {
              const id = makeRowId();
              setHolidays((all) => [
                ...all,
                { id, date: '', label: '', mode: 'unset', open: '10:00', close: '14:00', touched: false },
              ]);
              requestAnimationFrame(() => dateRefs.current.get(id)?.focus());
            }}
          >
            Add special date
          </button>
          {availablePresets.slice(0, 5).map((preset) => (
            <button
              key={preset.date}
              type="button"
              class="btn btn-small btn-ghost"
              onClick={() =>
                setHolidays((all) => [
                  ...all,
                  { id: makeRowId(), date: preset.date, label: preset.label, mode: 'unset', open: '10:00', close: '14:00', touched: false },
                ])
              }
            >
              + {preset.label}
            </button>
          ))}
        </div>
      </section>

      {/* Google Business Profile */}
      <section class="card">
        <div class="sh-section-head">
          <h2>Google Business Profile</h2>
        </div>

        {oauthBanner && (
          <div
            class={`sh-alert ${oauthBanner.kind === 'error' ? 'sh-alert-error' : 'sh-alert-ok'}`}
            role={oauthBanner.kind === 'error' ? 'alert' : 'status'}
          >
            {oauthBanner.text}
          </div>
        )}

        {data.google.needs_location && (
          <div class="sh-alert sh-alert-warn" role="alert">
            <p class="sh-alert-title">
              {isOwner
                ? 'Choose which Google Business Profile listing belongs to Sunny & Ranney:'
                : 'Google is signed in, waiting for Peter Ranney to choose the Sunny & Ranney listing.'}
            </p>
            {isOwner && (data.google.available_locations?.length ?? 0) > 0 && (
              <div class="sh-location-list">
                {data.google.available_locations!.map((loc) => (
                  <div key={loc.name} class="sh-location-choice">
                    <div class="sh-location-meta">
                      <span class="sh-location-title">{loc.title}</span>
                      {loc.address && <span class="muted">{loc.address}</span>}
                    </div>
                    <button
                      type="button"
                      class="btn btn-small btn-dark"
                      disabled={busy}
                      onClick={() => pickGoogleLocation(loc.name)}
                    >
                      {pickingLocation ? 'Saving...' : 'Use this listing'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {data.google.conflict && (
          <div class="sh-alert sh-alert-warn" role="alert">
            <p class="sh-alert-title">Google currently has different hours. Nothing on Google was overwritten.</p>
            <ul class="sh-diff-list">
              {data.google.conflict.differences.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
            <div class="sh-inline-actions">
              <button
                type="button"
                class="btn btn-small"
                disabled={busy}
                onClick={() => (dirty ? save(true) : pushGoogleNow(true))}
              >
                Replace Google with these hours
              </button>
              <button type="button" class="btn btn-small btn-ghost" disabled={busy} onClick={loadRemoteGoogleHours}>
                Load Google’s current hours
              </button>
            </div>
          </div>
        )}

        {data.google.error && (
          <div class="sh-alert sh-alert-error" role="alert">
            {data.google.error}
          </div>
        )}

        {data.google.configured && (data.google.location_title || data.google.account_email) && (
          <p class="muted">
            Listing: {data.google.location_title ?? 'Connected listing'}
            {data.google.location_address ? ` (${data.google.location_address})` : ''}
            {data.google.account_email ? `, connected via ${data.google.account_email}` : ''}.
          </p>
        )}

        {data.google.synced && data.google.synced_at && !data.google.conflict && (
          <p class="muted">Synced automatically with Google ({formatEasternWhen(data.google.synced_at)}). Every save updates Google on its own.</p>
        )}

        {!data.google.configured && !data.google.needs_location && (
          <p class="muted">
            {isOwner
              ? data.google.can_connect === false
                ? 'Google sign-in is not configured on Medusa yet. Once configured, click Connect Google here.'
                : 'Connect your Google Business Profile once. After that, every save updates Google automatically.'
              : 'Google is not connected yet. Ask Peter Ranney to connect Google Business Profile.'}
          </p>
        )}

        {data.google.configured && !data.google.live && (
          <p class="muted">
            This is a test copy, so Google is not changed. On the live server, every save updates Google automatically.
          </p>
        )}

        {data.google.ready && !data.google.synced && !data.google.error && !data.google.conflict && (
          <p class="muted">Connected to Google. Saving updates your Google listing automatically.</p>
        )}

        {((data.google.ready && !data.google.synced && !data.google.conflict) ||
          (isOwner &&
            ((!data.google.configured && !data.google.needs_location && data.google.can_connect !== false) ||
              data.google.source === 'oauth' ||
              data.google.needs_location))) && (
          <div class="sh-inline-actions">
            {data.google.ready && !data.google.synced && !data.google.conflict && (
              <>
                <button
                  type="button"
                  class="btn btn-small"
                  disabled={!data.settings.set || dirty || busy}
                  onClick={() => pushGoogleNow(false)}
                >
                  {syncingGoogle ? 'Retrying...' : 'Retry Google sync'}
                </button>
                {dirty && <span class="muted">Save your changes first.</span>}
              </>
            )}

            {isOwner && !data.google.configured && !data.google.needs_location && data.google.can_connect !== false && (
              <button type="button" class="btn btn-small btn-dark" disabled={busy} onClick={connectGoogle}>
                {connectingGoogle ? 'Opening Google...' : 'Connect Google'}
              </button>
            )}

            {isOwner && (data.google.source === 'oauth' || data.google.needs_location) && (
              <>
                {data.google.can_connect !== false && (
                  <button type="button" class="btn btn-small btn-ghost" disabled={busy} onClick={connectGoogle}>
                    {connectingGoogle ? 'Opening Google...' : 'Reconnect Google'}
                  </button>
                )}
                {confirmDisconnect ? (
                  <>
                    <button
                      type="button"
                      class="btn btn-small btn-danger"
                      disabled={busy}
                      onClick={disconnectGoogle}
                    >
                      {disconnectingGoogle ? 'Disconnecting...' : 'Confirm disconnect'}
                    </button>
                    <button
                      type="button"
                      class="btn btn-small btn-ghost"
                      disabled={busy}
                      onClick={() => setConfirmDisconnect(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    class="btn btn-small btn-ghost btn-danger"
                    disabled={busy}
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    Disconnect
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* Single Apple Business Connect section */}
      <section class="card">
        <div class="sh-section-head">
          <h2>Apple Business Connect</h2>
          <p class="muted">
            Apple does not offer a direct API for a single store.{' '}
            {data.apple.marked_at
              ? `Last marked updated by ${data.apple.marked_by ?? 'staff'}, ${formatEasternWhen(data.apple.marked_at)}.`
              : 'Use the three steps below after saving hours.'}
          </p>
        </div>

        {data.apple.needs_update && data.apple.changes.length > 0 && (
          <div class="sh-diff-box">
            <p class="sh-alert-title">Changed since Apple was last updated:</p>
            <ul class="sh-diff-list">
              {data.apple.changes.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          </div>
        )}

        <ol class="sh-steps">
          <li>
            <span class="sh-step-num">1.</span>
            <button type="button" class="btn btn-small" disabled={dirty || busy} onClick={copyForApple}>
              Copy hours
            </button>
            <button type="button" class="btn btn-small btn-ghost" onClick={() => setShowAllHours((v) => !v)}>
              {showAllHours ? 'Hide all hours' : 'Show all hours'}
            </button>
          </li>
          <li>
            <span class="sh-step-num">2.</span>
            <a class="btn btn-small" href={openAppleHref} target="_blank" rel="noopener noreferrer">
              Open Apple Business
            </a>
          </li>
          <li>
            <span class="sh-step-num">3.</span>
            <button
              type="button"
              class="btn btn-small"
              disabled={!data.settings.set || dirty || busy || data.apple.synced}
              onClick={markAppleUpdated}
            >
              {markingApple ? 'Saving...' : data.apple.synced ? 'Apple is up to date' : 'I updated Apple'}
            </button>
            {appleDisabledReason && <span class="muted">{appleDisabledReason}</span>}
          </li>
        </ol>

        {showAllHours && <pre class="sh-hours-pre">{data.apple.checklist_text}</pre>}

        <div class="sh-apple-link-field">
          <label for="sh-apple-url">Direct Apple Business link (optional)</label>
          <input
            id="sh-apple-url"
            type="url"
            aria-invalid={badAppleUrl}
            placeholder="https://business.apple.com/..."
            value={appleUrl}
            onInput={(e) => setAppleUrl((e.currentTarget as HTMLInputElement).value)}
          />
          {badAppleUrl && (
            <p class="sh-error" role="alert">
              Enter an https://business.apple.com or https://businessconnect.apple.com link, or leave blank.
            </p>
          )}
        </div>
      </section>

      {/* Save bar: Save is the only primary button */}
      <div class="card sh-save-bar">
        <p class="muted">
          {data.google.ready
            ? 'Saving updates POS registers, pickup notices, and Google automatically.'
            : 'Saving updates POS registers and pickup notices right away.'}
        </p>
        <div class="sh-save-actions">
          {dirty && <span class="sh-unsaved">Unsaved changes</span>}
          <button
            type="button"
            class="btn btn-primary"
            disabled={hasValidationErrors || busy}
            onClick={() => save(false)}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
