import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { refreshNavMarks, toast } from '@/lib/admin/toast-event';
import type { HoursSyncCheck } from '@/lib/store-hours/server';
import {
  DAY_NAMES,
  appleBusinessLink,
  appleCheckToast,
  applePanel,
  formatEasternWhen,
  gbpErrorMessage,
  googlePanel,
  isAppleCheckFresher,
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
    connection_error?: string | null;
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
  google_refreshed?: boolean;
  website_rebuild_queued?: boolean;
  will_deploy_at?: string | null;
  price_book?: { updated: boolean; version?: string; error?: string };
  sync_check?: HoursSyncCheck | null;
}

export interface AppProps {
  initial: HoursResponse | null;
  syncCheck?: HoursSyncCheck | null;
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

export default function StoreHoursApp({ initial, syncCheck: initialSyncCheck = null, problem, today, isOwner }: AppProps) {
  const initRegular = initial?.settings.regular ?? [];
  const initRows = initial ? toRows(initial.settings.holidays) : [];
  const initUrl = initial?.apple.url ?? '';

  const [data, setData] = useState<HoursResponse | null>(initial);
  const [syncCheck, setSyncCheck] = useState<HoursSyncCheck | null>(initialSyncCheck ?? initial?.sync_check ?? null);
  const [otherSaveConflict, setOtherSaveConflict] = useState(false);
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
  const [checkingGoogle, setCheckingGoogle] = useState(false);
  const [checkingApple, setCheckingApple] = useState(false);
  const [rebuildingWebsite, setRebuildingWebsite] = useState(false);
  const [markingApple, setMarkingApple] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [disconnectingGoogle, setDisconnectingGoogle] = useState(false);
  const [pickingLocationName, setPickingLocationName] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [oauthBanner, setOauthBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const dateRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const addHolidayBtnRef = useRef<HTMLButtonElement | null>(null);
  const disconnectBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmDisconnectBtnRef = useRef<HTMLButtonElement | null>(null);
  const dirtyRef = useRef(false);
  const currentSigRef = useRef('');
  const unmountedRef = useRef(false);
  const presets = useMemo(() => upcomingHolidayPresets(today), [today]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setConnectingGoogle(false);
    };
    window.addEventListener('pageshow', onPageShow);

    const url = new URL(window.location.href);
    const googleStatus = url.searchParams.get('google');
    const googleErrCode = url.searchParams.get('google_error');
    if (googleStatus || googleErrCode) {
      const errText = gbpErrorMessage(googleErrCode);
      if (errText) {
        setOauthBanner({ kind: 'error', text: errText });
      } else if (googleStatus === 'pick_location' && initial?.google.needs_location) {
        setOauthBanner({ kind: 'ok', text: 'Google signed in. Choose the Sunny & Ranney listing below.' });
      } else if (
        (googleStatus === 'connected' ||
          googleStatus === 'connected_conflict' ||
          googleStatus === 'connected_sync_failed') &&
        initial?.google.configured
      ) {
        const place = [initial.google.location_title, initial.google.location_address].filter(Boolean).join(' - ');
        setOauthBanner({ kind: 'ok', text: place ? `Connected to ${place}.` : 'Connected to Google Business Profile.' });
      }

      url.searchParams.delete('google');
      url.searchParams.delete('google_error');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('pageshow', onPageShow);
    };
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
    if (answer.sync_check !== undefined) setSyncCheck(answer.sync_check);
    setOtherSaveConflict(false);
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

  const applyServerUpdate = (answer: HoursResponse) => {
    if (!dirtyRef.current) {
      loadFull(answer);
      return;
    }
    if (answer.sync_check !== undefined) setSyncCheck(answer.sync_check);
    if (data && answer.settings.hash !== data.settings.hash) {
      setOtherSaveConflict(true);
      setData((prev) =>
        prev
          ? {
              ...prev,
              google: answer.google,
              apple: answer.apple,
              google_pushed: answer.google_pushed,
            }
          : answer,
      );
      return;
    }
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

  const jumpToSection = (sectionId: string) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const el = document.getElementById(sectionId);
    if (!el) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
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
  dirtyRef.current = dirty;
  currentSigRef.current = currentSig;
  const busy =
    saving ||
    syncingGoogle ||
    checkingGoogle ||
    rebuildingWebsite ||
    markingApple ||
    connectingGoogle ||
    disconnectingGoogle ||
    pickingLocationName !== null;

  const checkGoogleNow = async () => {
    if (busy) return;
    setCheckingGoogle(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/check-google/', {});
      applyServerUpdate(answer);
      refreshNavMarks();
      const googleSrc = answer.sync_check?.sources.find((s) => s.id === 'google_email');
      if (googleSrc?.status === 'synced') {
        if (answer.website_rebuild_queued) {
          toast('Google matches Admin. Queued a website rebuild (15 to 30 minutes).');
        } else {
          toast('Google matches Admin.');
        }
      } else if (googleSrc?.status === 'pending') {
        toast('Google is still updating your new hours. Try Check Google now again in a few minutes.');
      } else if (googleSrc?.status === 'out_of_sync') {
        toast('Google still shows different hours than Admin.', 'error');
      } else {
        toast('Checked Google.');
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setCheckingGoogle(false);
    }
  };

  const checkAppleNow = async () => {
    if (checkingApple || busy) return;
    setCheckingApple(true);
    try {
      const currentAppleCheckedAt = syncCheck?.sources.find((s) => s.id === 'apple_maps')?.checkedAt ?? null;
      const triggered = await callApi<{ ok: boolean; previous_checked_at?: string | null; started_at?: string }>(
        '/api/admin/store-hours/check-apple/',
        {},
      );
      const baseline = triggered.previous_checked_at ?? currentAppleCheckedAt;
      const params = new URLSearchParams();
      if (triggered.started_at) params.set('since', triggered.started_at);
      if (baseline) params.set('baseline', baseline);
      const pollPath = `/api/admin/store-hours/check-apple/${params.size ? `?${params.toString()}` : ''}`;

      // Poll lightweight D1 + workflow status every 4s for up to 4 minutes (60 attempts)
      const maxPolls = 60;
      for (let attempt = 0; attempt < maxPolls; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        if (unmountedRef.current) return;
        try {
          const status = await callApi<{ checked_at?: string | null; run_status?: string }>(pollPath);
          if (unmountedRef.current) return;
          if (isAppleCheckFresher(status.checked_at, baseline)) {
            const answer = await callApi<HoursResponse>('/api/admin/store-hours/');
            if (unmountedRef.current) return;
            applyServerUpdate(answer);
            refreshNavMarks();
            const appleSrc = answer.sync_check?.sources.find((s) => s.id === 'apple_maps');
            const msg = appleCheckToast(appleSrc?.status);
            toast(msg.text, msg.tone === 'error' ? 'error' : undefined);
            return;
          }
          if (status.run_status === 'failed') {
            toast('The Apple check failed to run. Try again in a moment.', 'error');
            return;
          }
        } catch {
          // Transient poll error; keep polling until timeout.
        }
      }

      if (!unmountedRef.current) {
        toast('Apple check is taking longer than usual. Reload in a minute to check.');
      }
    } catch (err) {
      if (!unmountedRef.current) toast((err as Error).message, 'error');
    } finally {
      if (!unmountedRef.current) setCheckingApple(false);
    }
  };

  const rebuildWebsiteNow = async () => {
    if (busy) return;
    setRebuildingWebsite(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/rebuild-website/', {});
      applyServerUpdate(answer);
      refreshNavMarks();
      toast(
        answer.will_deploy_at
          ? `Website rebuild queued (starts around ${formatEasternWhen(answer.will_deploy_at)}).`
          : 'Website rebuild queued. Public pages update in about 15 to 30 minutes.',
      );
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setRebuildingWebsite(false);
    }
  };

  const save = async (confirmOverwriteGoogle = false) => {
    setAttemptedSave(true);
    if (hasValidationErrors) return;
    setSaving(true);
    const sentSig = currentSig;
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
      if (currentSigRef.current === sentSig) {
        loadFull(answer);
      } else {
        setData(answer);
        if (answer.sync_check !== undefined) setSyncCheck(answer.sync_check);
        setOtherSaveConflict(false);
        setSavedSig(sentSig);
      }
      refreshNavMarks();
      const pbWarn = answer.price_book && !answer.price_book.updated ? ' Registers could not refresh yet.' : '';
      if (answer.google.conflict) {
        toast('Saved here, but Google has different hours. Check Google below before replacing them.', 'error');
      } else if (answer.google_pushed) {
        toast(
          `Saved and pushed to Google. Registers update within a minute. To update the website today, click Check Google now in a few minutes. Otherwise it updates after the morning check.${pbWarn}`,
        );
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
      applyServerUpdate(answer);
      refreshNavMarks();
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
    if (dirty || busy || checkingApple || !data.settings.set) return;
    setMarkingApple(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/apple-synced/', {
        expected_hash: data.settings.hash,
        ...(badAppleUrl ? {} : { apple_url: trimmedAppleUrl || null }),
      });
      applyServerUpdate(answer);
      refreshNavMarks();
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
    if (!isOwner || dirty || busy) return;
    setConnectingGoogle(true);
    try {
      const started = await callApi<{ authorize_url?: string }>('/api/admin/store-hours/google/connect/', {});
      if (typeof started?.authorize_url === 'string' && started.authorize_url) {
        window.location.assign(started.authorize_url);
        return;
      }
      toast('Could not start Google sign-in. Try again.', 'error');
      setConnectingGoogle(false);
    } catch (err) {
      toast((err as Error).message, 'error');
      setConnectingGoogle(false);
    }
  };

  const pickGoogleLocation = async (locationName: string) => {
    if (!isOwner || busy) return;
    setPickingLocationName(locationName);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/google/location/', {
        location_name: locationName,
      });
      applyServerUpdate(answer);
      refreshNavMarks();
      const place = [answer.google.location_title, answer.google.location_address].filter(Boolean).join(' - ');
      setOauthBanner(place ? { kind: 'ok', text: `Connected to ${place}.` } : null);
      if (answer.google.conflict) {
        toast('Connected, but Google has different hours. Review the differences below.', 'error');
      } else if (answer.google_pushed) {
        toast('Connected and pushed store hours to Google.');
      } else if (answer.google.error) {
        toast(`Connected, but Google did not update: ${answer.google.error}`, 'error');
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setPickingLocationName(null);
    }
  };

  const openDisconnectConfirm = () => {
    setConfirmDisconnect(true);
    requestAnimationFrame(() => confirmDisconnectBtnRef.current?.focus());
  };

  const cancelDisconnectConfirm = () => {
    setConfirmDisconnect(false);
    requestAnimationFrame(() => disconnectBtnRef.current?.focus());
  };

  const disconnectGoogle = async () => {
    if (!isOwner || busy) return;
    setDisconnectingGoogle(true);
    try {
      const answer = await callApi<HoursResponse>('/api/admin/store-hours/google/disconnect/', {});
      applyServerUpdate(answer);
      refreshNavMarks();
      setConfirmDisconnect(false);
      setOauthBanner(null);
      toast('Disconnected Google Business Profile.');
    } catch (err) {
      toast((err as Error).message, 'error');
      setConfirmDisconnect(false);
      requestAnimationFrame(() => disconnectBtnRef.current?.focus());
    } finally {
      setDisconnectingGoogle(false);
    }
  };

  const googleDrifted = syncCheck?.sources.find((s) => s.id === 'google_email')?.status === 'out_of_sync';
  const gPanel = googlePanel(data.google, isOwner, data.settings.set, googleDrifted);
  const googleBadge = gPanel.badge;
  const hasDirtyDisabledGoogleAction =
    dirty && gPanel.actions.some((a) => a === 'connect' || a === 'reconnect' || a === 'retry' || a === 'send');

  const appleSource = syncCheck?.sources.find((s) => s.id === 'apple_maps') ?? null;
  const aPanel = applePanel(data.apple, appleSource, data.settings.set);
  const appleBadge = aPanel.badge;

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

      {otherSaveConflict && (
        <div class="card sh-alert sh-alert-warn" role="alert">
          Someone else saved new hours. Reload before saving.
        </div>
      )}

      {/* Sync check across Admin/POS, Google & weekly email, Website, and Apple Maps */}
      {syncCheck && (() => {
        let headerSubtitle = 'Waiting on the first check.';
        let headerBadgeCls = 'badge';
        let headerBadgeLabel = 'Not checked yet';

        if (syncCheck.loadError) {
          headerSubtitle = syncCheck.loadError;
          headerBadgeCls = 'badge badge-alert';
          headerBadgeLabel = 'Check failed';
        } else if (syncCheck.awaitingInitialSave) {
          headerSubtitle = 'Save your hours below to start checking.';
          headerBadgeCls = 'badge';
          headerBadgeLabel = 'Not saved yet';
        } else if (syncCheck.outOfSyncCount > 0 && syncCheck.failedCount > 0) {
          headerSubtitle = `${syncCheck.outOfSyncCount} ${syncCheck.outOfSyncCount === 1 ? 'place is' : 'places are'} out of sync with Admin, and ${syncCheck.failedCount} ${syncCheck.failedCount === 1 ? 'check' : 'checks'} failed.`;
          headerBadgeCls = 'badge badge-warn';
          headerBadgeLabel = `${syncCheck.outOfSyncCount} out of sync`;
        } else if (syncCheck.outOfSyncCount > 0) {
          headerSubtitle = `${syncCheck.outOfSyncCount} ${syncCheck.outOfSyncCount === 1 ? 'place is' : 'places are'} out of sync with Admin.`;
          headerBadgeCls = 'badge badge-warn';
          headerBadgeLabel = `${syncCheck.outOfSyncCount} out of sync`;
        } else if (syncCheck.failedCount > 0) {
          headerSubtitle = `${syncCheck.failedCount} ${syncCheck.failedCount === 1 ? 'check' : 'checks'} failed.`;
          headerBadgeCls = 'badge badge-alert';
          headerBadgeLabel = `${syncCheck.failedCount} failed`;
        } else if (syncCheck.staleCount > 0) {
          headerSubtitle = `${syncCheck.staleCount} morning ${syncCheck.staleCount === 1 ? 'check is' : 'checks are'} out of date.`;
          headerBadgeCls = 'badge badge-warn';
          headerBadgeLabel = 'Stale check';
        } else if (syncCheck.pendingCount > 0) {
          headerSubtitle = 'Updated in Admin. Waiting for confirmation or website rebuild.';
          headerBadgeCls = 'badge';
          headerBadgeLabel = 'Pending update';
        } else if (syncCheck.allSynced) {
          headerSubtitle = 'Every checked place matches your Admin hours.';
          headerBadgeCls = 'badge badge-approved';
          headerBadgeLabel = 'All in sync';
        }

        return (
          <section class="card">
            <div class="sh-sync-head">
              <div>
                <h2>Where your hours are</h2>
                <p class="muted">{headerSubtitle}</p>
              </div>
              <div class="sh-sync-head-actions">
                <span class={headerBadgeCls}>{headerBadgeLabel}</span>
                {!syncCheck.loadError && (
                  <>
                    <button
                      type="button"
                      class="btn btn-small"
                      disabled={busy}
                      onClick={checkGoogleNow}
                    >
                      {checkingGoogle ? 'Checking Google...' : 'Check Google now'}
                    </button>
                    <button
                      type="button"
                      class="btn btn-small"
                      disabled={busy || checkingApple}
                      onClick={checkAppleNow}
                    >
                      {checkingApple ? 'Checking Apple...' : 'Check Apple now'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {syncCheck.loadError ? (
              <div class="sh-alert sh-alert-error" role="alert">
                {syncCheck.loadError}
              </div>
            ) : (
              <div class="sh-sync-list">
                <div class="sh-sync-row">
                  <div class="sh-sync-row-top">
                    <span class="sh-sync-name">Admin &amp; POS registers</span>
                    <span class="badge">{data.settings.set ? 'Saved' : 'Default'}</span>
                  </div>
                  <p class="muted sh-sync-summary">
                    {syncCheck.adminSummary}
                    {data.settings.set
                      ? ' · Registers update within a minute of saving.'
                      : ' · Save below to set live hours.'}
                  </p>
                </div>

                {syncCheck.sources.map((src) => {
                  const googleSrcStatus = syncCheck.sources.find((s) => s.id === 'google_email')?.status;
                  const isAppleChecking = src.id === 'apple_maps' && checkingApple;
                  const badgeCls = isAppleChecking
                    ? 'badge'
                    : src.status === 'synced'
                      ? 'badge badge-approved'
                      : src.status === 'out_of_sync' || src.status === 'stale'
                        ? 'badge badge-warn'
                        : src.status === 'error'
                          ? 'badge badge-alert'
                          : 'badge';
                  const badgeLabel = isAppleChecking
                    ? 'Checking...'
                    : src.status === 'synced'
                      ? 'In sync'
                      : src.status === 'out_of_sync'
                        ? 'Out of sync'
                        : src.status === 'pending'
                          ? src.id === 'website'
                            ? src.pendingKind === 'rebuild_queued'
                              ? 'Rebuild queued'
                              : 'Waiting on Google'
                            : 'Pending check'
                          : src.status === 'stale'
                            ? 'Stale check'
                            : src.status === 'error'
                              ? 'Check failed'
                              : src.status === 'uncompared'
                                ? src.id === 'website'
                                  ? 'Current build'
                                  : 'Last read'
                                : 'Not checked yet';
                  const rowTone = isAppleChecking
                    ? ''
                    : src.status === 'out_of_sync' || src.status === 'stale'
                      ? 'sh-sync-row-warn'
                      : src.status === 'error'
                        ? 'sh-sync-row-error'
                        : '';
                  const whenPrefix =
                    src.id === 'website'
                      ? 'Built'
                      : src.status === 'stale'
                        ? 'Last checked'
                        : 'Checked';

                  return (
                    <div key={src.id} class={`sh-sync-row ${rowTone}`}>
                      <div class="sh-sync-row-top">
                        <span class="sh-sync-name">{src.label}</span>
                        <div class="sh-sync-row-meta">
                          {src.checkedAt && (
                            <span class="muted sh-sync-when">
                              {whenPrefix} {formatEasternWhen(src.checkedAt)}
                              {src.lastReadAt ? ` · Last read ${formatEasternWhen(src.lastReadAt)}` : ''}
                            </span>
                          )}
                          <span class={badgeCls}>{badgeLabel}</span>
                        </div>
                      </div>
                      {isAppleChecking ? (
                        <p class="muted sh-sync-summary">Checking Apple Maps now...</p>
                      ) : (
                        <>
                          {(src.status === 'synced' || src.status === 'uncompared') && src.summary && (
                            <p class="muted sh-sync-summary">{src.summary}</p>
                          )}
                          {src.status === 'out_of_sync' && src.diffs.length > 0 && (
                            <>
                              <ul class="sh-diff-list sh-sync-diffs">
                                {src.diffs.map((line) => (
                                  <li key={line}>• {line}</li>
                                ))}
                              </ul>
                              {src.note && <p class="muted sh-sync-summary">{src.note}</p>}
                              <div class="sh-sync-row-action">
                                {src.id === 'website' ? (
                                  src.canRebuild ? (
                                    <button
                                      type="button"
                                      class="btn btn-small"
                                      disabled={busy}
                                      onClick={rebuildWebsiteNow}
                                    >
                                      {rebuildingWebsite ? 'Queuing rebuild...' : 'Rebuild website'}
                                    </button>
                                  ) : googleSrcStatus === 'synced' ? (
                                    <button
                                      type="button"
                                      class="btn btn-small"
                                      disabled={busy}
                                      onClick={checkGoogleNow}
                                    >
                                      {checkingGoogle ? 'Checking Google...' : 'Check Google now'}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      class="btn btn-small"
                                      onClick={() => jumpToSection('sh-google-card')}
                                    >
                                      Review Google
                                    </button>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    class="btn btn-small"
                                    onClick={() =>
                                      jumpToSection(src.id === 'google_email' ? 'sh-google-card' : 'sh-apple-card')
                                    }
                                  >
                                    {src.id === 'google_email' ? 'Review Google' : 'Fix in Apple'}
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                          {(src.status === 'pending' ||
                            src.status === 'stale' ||
                            src.status === 'error' ||
                            src.status === 'unknown') &&
                            src.note && (
                              <p class="muted sh-sync-summary">
                                {src.status === 'pending' && src.pendingKind === 'rebuild_queued' && src.willDeployAt
                                  ? Date.parse(src.willDeployAt) <= Date.now()
                                    ? 'Website rebuild should be running now. Reload in a few minutes to check.'
                                    : `Website rebuild queued (starts around ${formatEasternWhen(src.willDeployAt)}).`
                                  : src.note}
                              </p>
                            )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}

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
      <section id="sh-google-card" tabIndex={-1} class="card">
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

        {data.google.needs_location && isOwner && (data.google.available_locations?.length ?? 0) > 0 && (
          <div class="sh-alert sh-alert-warn">
            <p class="sh-alert-title">Choose which Google Business Profile listing belongs to Sunny &amp; Ranney:</p>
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
                    {pickingLocationName === loc.name ? 'Saving...' : 'Use this listing'}
                  </button>
                </div>
              ))}
            </div>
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

        <p class="muted">{gPanel.statusLine}</p>

        {gPanel.actions.length > 0 && (
          <div class="sh-inline-actions">
            {gPanel.actions.includes('retry') && (
              <button
                type="button"
                class="btn btn-small"
                disabled={!data.settings.set || dirty || busy}
                onClick={() => pushGoogleNow(false)}
              >
                {syncingGoogle ? 'Retrying...' : 'Retry Google sync'}
              </button>
            )}

            {gPanel.actions.includes('send') && (
              <button
                type="button"
                class="btn btn-small"
                disabled={!data.settings.set || dirty || busy}
                onClick={() => pushGoogleNow(false)}
              >
                {syncingGoogle ? 'Sending...' : 'Send hours to Google'}
              </button>
            )}

            {gPanel.actions.includes('connect') && (
              <button type="button" class="btn btn-small btn-dark" disabled={dirty || busy} onClick={connectGoogle}>
                {connectingGoogle ? 'Opening Google...' : 'Connect Google'}
              </button>
            )}

            {gPanel.actions.includes('reconnect') && (
              <button type="button" class="btn btn-small btn-ghost" disabled={dirty || busy} onClick={connectGoogle}>
                {connectingGoogle ? 'Opening Google...' : 'Reconnect Google'}
              </button>
            )}

            {gPanel.actions.includes('disconnect') &&
              (confirmDisconnect ? (
                <>
                  <button
                    ref={confirmDisconnectBtnRef}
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
                    onClick={cancelDisconnectConfirm}
                  >
                    Cancel
                  </button>
                  <span class="muted">Saves will stop updating Google until you connect again.</span>
                </>
              ) : (
                <button
                  ref={disconnectBtnRef}
                  type="button"
                  class="btn btn-small btn-ghost btn-danger"
                  disabled={busy}
                  onClick={openDisconnectConfirm}
                >
                  Disconnect
                </button>
              ))}

            {hasDirtyDisabledGoogleAction && <span class="muted">Save your changes first.</span>}
          </div>
        )}
      </section>

      {/* Single Apple Business Connect section */}
      <section id="sh-apple-card" tabIndex={-1} class="card">
        <div class="sh-section-head">
          <h2>Apple Business Connect</h2>
          <p class="muted">{aPanel.statusLine}</p>
        </div>

        {aPanel.diffsTitle && aPanel.diffs.length > 0 && (
          <div class="sh-diff-box">
            <p class="sh-alert-title">{aPanel.diffsTitle}</p>
            <ul class="sh-diff-list">
              {aPanel.diffs.map((line) => (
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
              disabled={!data.settings.set || dirty || busy || checkingApple || aPanel.markDisabled}
              onClick={markAppleUpdated}
            >
              {markingApple ? 'Saving...' : aPanel.markLabel}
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
