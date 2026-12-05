import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map, Marker, type MapRef } from '@maplibre/maplibre-react-native';
import { destinationMarker } from './src/core/marker';
import HouseNumbers from './src/HouseNumbers';
import { cameraZoom } from './src/core/houseLabels';
import * as Location from 'expo-location';
import { initVoice, say, setMuted } from './src/voice';
import * as Linking from 'expo-linking';
import * as Clipboard from 'expo-clipboard';
import { c, radius, space } from './src/theme';
import { FOLLOW, GNAF_CREDIT, GNAF_LICENCE_URL, OSM_CREDIT, OVERTURE_CREDIT, OVERTURE_LICENCE_URL, ROUTE_COLOR, ROUTE_GLOW, navyStyle } from './src/mapStyle';
import { config } from './src/config';
import { fetchLimits, fetchLoop, fetchRoute, searchPlaces } from './src/api';
import { loopRejoin } from './src/core/loop';
import { Latest } from './src/core/latest';
import { SIGN_IN_LATER_MESSAGE, SignInGate } from './src/core/signin';
import { SEARCH_DEBOUNCE_MS, autoPick, busyWaitMs, formatDistance, searchRowText, worthSearching, type SearchResult, type SearchState } from './src/core/geocode';
import { RouteTracker, TRACKER_DEFAULTS, limitAt, overLimit, roadEndsNote, type Progress, type SpeedLimit } from './src/core/progress';
import { UNDO_MS, addRecent, clearPlaces, emptyPlaces, refLabel, removePlace, setSlot, toPlace, type PlaceRef, type PlacesState } from './src/core/places';
import { loadPlaces, savePlaces, wipePlaces } from './src/placesStore';
import { loadRouteOptions, saveRouteOptions } from './src/routeOptionsStore';
import { ROUTE_OPTION_ROWS, anyRouteOption, emptyRouteOptions, routeOptionsChip, routeOptionsRefusal, type RouteOptions } from './src/core/routeOptions';
import { loadCorrections, saveCorrections, wipeCorrections } from './src/correctionsStore';
import { CORRECTION_TAG, DIRECTIONS, MOVE_STEPS, applyCorrection, canMove, emptyCorrections, moveLabel, nudge, resetCorrection, setCorrection, type CorrectionsState } from './src/core/corrections';
import { clearTrip, loadTrip, saveTrip } from './src/tripStore';
import { makeTrip, resumeText, type TripRecord } from './src/core/trip';
import { checkSession, dropSession, loadSession, logout } from './src/auth';
import { shouldCheckToken } from './src/core/session';
import { RateLimitedError, RerouteGate, describeFailure } from './src/core/failure';
import LoginScreen from './src/LoginScreen';
import { parseIncoming, pasted, type Mode, type Place } from './src/core/intents';
import { FIRST_LOAD_TIMEOUT_MS, loadFirst } from './src/core/loadFirst';
import { LANDSCAPE_CREDIT_H, cameraBearing, compassReading, fitZoom, followPadding, isLandscape, landscapeColumn, landscapeLeft, speedSignSide } from './src/core/camera';
import { HeadingFuser, compassNote, shouldPublish } from './src/core/orientation';
import { setSensorLocation, watchCompass } from './src/headingSensor';
import { formatTrip, movedOff } from './src/core/arrival';
import { remainingLine } from './src/core/puck';
import { gpsPlan, screenStaysOn } from './src/core/gps';
import { NoticeThrottle, noticeText } from './src/core/tripNotice';
import { askNotificationPermission, tripService } from './src/tripService';
import PuckLayers from './src/PuckLayers';
import { OFFLINE_NOTE, OFFLINE_SEARCH, isOffline, localMatches, quietWhileNavigating } from './src/core/offline';
import { DeadReckoner, pointAlong } from './src/core/deadReckon';
import { SpeedFilter, type Fix } from './src/core/fixSpeed';
import { arrivalAhead, bannerText, continuePrompt, fmtDist, nextPrompt, tripLine } from './src/core/guidance';
import { TOUCH_MIN_DP, loopLabel, modeLabel, northLabel, resultLabel, speedSignLabel, turnLabel, voiceLabel } from './src/core/a11y';
import type { Route } from './src/core/valhalla';
import { DEFAULT_GOAL_M, RunTracker, due, eventLines, finishedFromSnapshot, fmtKm, fmtTime, type RunEvent, type RunRecord, type RunSnapshot, type RunStats } from './src/core/run';
import { MAX_RUNS, linesToString } from './src/core/runHistory';
import { addRow, rowOf, type Row } from './src/core/runStats';
import { clearActiveRun, deleteRun, loadActiveRun, loadRuns, loadWeight, saveActiveRun, saveRun, saveWeight } from './src/runStore';
import { chimeAndSay } from './src/chime';
import { RunGoal, RunHistory, RunInterrupted, RunLive, RunSummary, WeightEditor } from './src/RunUi';

const MODES: Mode[] = ['drive', 'walk', 'run'];
const LOOPS = [3000, 5000, 10000];

function Main({ onLoggedOut }: { onLoggedOut: () => void }) {
  // Is the login still good? Checked on start, when the app returns to the front, and when the map fails to load (tile 401s never reach JS).
  const lastCheck = useRef<number | null>(null);
  // A dead login in the middle of a trip must not throw you out of the trip: the route and the GPS keep working, you sign in again after it.
  const signInGate = useRef(new SignInGate());
  const requireSignIn = () => {
    if (signInGate.current.request() === 'later') { setMsg(SIGN_IN_LATER_MESSAGE); return; }
    dropSession().then(onLoggedOut);
  };
  const tripEnded = () => { if (signInGate.current.tripEnded()) dropSession().then(onLoggedOut); };
  const verifyLogin = (force = false) => {
    if (!shouldCheckToken(lastCheck.current, Date.now(), force)) return;
    lastCheck.current = Date.now();
    checkSession().then((v) => { if (v === 'signin') requireSignIn(); });
  };
  useEffect(() => {
    verifyLogin();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') verifyLogin(); });
    return () => sub.remove();
  }, []);
  // Saved places (Home, Work, last 10 destinations): on this phone only.
  const [places, setPlaces] = useState<PlacesState>(emptyPlaces());
  const [saving, setSaving] = useState<'home' | 'work' | null>(null); // the next place you pick is saved here
  const [afterPlaces] = useState(() => loadFirst(loadPlaces, setPlaces)); // changes wait until the stored places are read (core/loadFirst.ts)
  const updatePlaces = (f: (p: PlacesState) => PlacesState) => afterPlaces(() => setPlaces((p) => { const n = f(p); savePlaces(n); return n; }));
  // Drive route options (avoid tolls, motorways, unpaved): on this phone only, read once at start like the places.
  const [routeOptions, setRouteOptions] = useState<RouteOptions>(emptyRouteOptions());
  const routeOptionsRef = useRef(routeOptions); routeOptionsRef.current = routeOptions;
  // Wait for the stored choice before the first route request (a shared link at start used to send one without it,
  // then a second with it). A read that fails or times out lets the route go ahead with what is known.
  const [optionsReady, setOptionsReady] = useState(false);
  const [afterOptions] = useState(() => loadFirst(loadRouteOptions, setRouteOptions, { onReady: () => setOptionsReady(true), timeoutMs: FIRST_LOAD_TIMEOUT_MS }));
  const updateRouteOptions = (f: (o: RouteOptions) => RouteOptions) => afterOptions(() => setRouteOptions((o) => { const n = f(o); saveRouteOptions(n); return n; }));
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [offOptionsHint, setOffOptionsHint] = useState(false);
  // Personal pin corrections ("Wrong spot? Move pin"): on this phone only.
  const [corrections, setCorrections] = useState<CorrectionsState>(emptyCorrections());
  const corrRef = useRef(corrections); corrRef.current = corrections;
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveStep, setMoveStep] = useState<number>(MOVE_STEPS[0]);
  useEffect(() => { loadCorrections().then(setCorrections); }, []);
  const withCorrections = (list: SearchResult[]): SearchResult[] => list.map((r) => { const place = applyCorrection(r.place, corrRef.current); return place.corrected ? { ...r, place, subtitle: [CORRECTION_TAG, r.subtitle].filter(Boolean).join(' · ') } : r; });
  const storeCorrections = (n: CorrectionsState) => { setCorrections(n); saveCorrections(n); };
  const moveBy = (east: number, north: number) => {
    if (!dest) return; const np = nudge(dest.lat, dest.lon, east, north);
    if (!canMove(dest, np.lat, np.lon)) { setMsg('That is too far from the address'); return; }
    const n = setCorrection(corrections, dest, np.lat, np.lon, Date.now()); storeCorrections(n); setDest(applyCorrection(dest, n));
  };
  const resetPin = () => { if (!dest) return; const n = resetCorrection(corrections, dest); storeCorrections(n); setDest(applyCorrection(dest, n)); setMoveOpen(false); };
  const slotName = (slot: 'home' | 'work') => (slot === 'home' ? 'Home' : 'Work');
  const startSaving = (slot: 'home' | 'work') => { setSaving(slot); setMsg(`Search a place to save as ${slotName(slot)}`); };
  const chooseDest = (p: Place) => { setQ(''); setResults([]); if (saving) { updatePlaces((s) => setSlot(s, saving, p)); setSaving(null); setMsg(''); } setDest(applyCorrection(p, corrRef.current)); };
  // Long-press a saved place: Remove (and Change for Home/Work). Remove can be undone for a few seconds.
  const [pick, setPick] = useState<PlaceRef | null>(null);
  const [undo, setUndo] = useState<{ prev: PlacesState; label: string } | null>(null);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), UNDO_MS); return () => clearTimeout(t); }, [undo]);
  const removeSaved = (ref: PlaceRef) => { const label = refLabel(places, ref); if (!label) { setPick(null); return; } setUndo({ prev: places, label }); updatePlaces((s) => removePlace(s, ref)); setPick(null); };
  const undoRemove = () => { if (undo) { updatePlaces(() => undo.prev); setUndo(null); } };
  const slotTap = (slot: 'home' | 'work') => { const v = places[slot]; if (v) chooseDest(toPlace(v)); else startSaving(slot); };
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const [offline, setOffline] = useState(false);
  const searchSeq = useRef(new Latest()), routeSeq = useRef(new Latest()); // on a weak signal an old reply can arrive after a newer one: it must not win
  const searchFailed = useRef(false), mapFailed = useRef(false);
  const searchCtl = useRef<AbortController | null>(null);
  const searchWait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined); // the "busy, trying again" timer
  const [sstate, setSstate] = useState<SearchState>(null);
  // One plain message, a Retry button when trying again can help, and the sign-in screen when the login is gone.
  const fail = (e: unknown, again?: () => void) => {
    const f = describeFailure(e);
    if (f.signIn) { requireSignIn(); return; }
    if (quietWhileNavigating(f, !!tracker.current)) { setOffline(true); return; } // mid-trip: the saved route keeps guiding; a small note, no message, no Retry (the reroute asks again by itself, slower each time)
    setOffOptionsHint(false); setMsg(f.message); setRetry(f.retry && again ? () => again : null);
  };
  // The router refusing a route while an avoid option is on must not leave a blank screen: say so and offer to turn
  // them off. Only the mode/options that request actually used count, so walk/run and "too far"/"no road" keep their message.
  const failRoute = (e: unknown, again: (() => void) | undefined, usedMode: Mode, usedOptions: RouteOptions) => {
    const refusal = routeOptionsRefusal(e, usedMode, usedOptions);
    if (refusal) { setOffOptionsHint(true); setMsg(refusal); setRetry(null); return; }
    fail(e, again);
  };
  // Through updateRouteOptions/afterOptions: a still-pending stored read cannot land later and turn an option back on.
  const turnRouteOptionsOff = () => { setOffOptionsHint(false); setOptionsOpen(false); setMsg(''); updateRouteOptions(() => emptyRouteOptions()); };
  const { width, height } = useWindowDimensions();
  // Turned sideways the route text and the buttons stack in one column on the left and the map keeps the rest (portrait is exactly as before).
  const land = isLandscape(width, height), colW = landscapeColumn(width), mapLeft = land ? landscapeLeft(width) : 0;
  const [mode, setMode] = useState<Mode>('drive');
  const [pos, setPos] = useState<Place | null>(null);
  const [heading, setHeading] = useState(0);
  const [northUp, setNorthUp] = useState(false); // false: the map turns to the way you face; true: north is always up
  const [course, setCourse] = useState(0); // the arrow's heading: GPS course while moving, the last one when slow or stopped
  const [route, setRoute] = useState<Route | null>(null);
  const [msg, setMsg] = useState('Waiting for GPS');
  const [dest, setDest] = useState<Place | null>(null);
  useEffect(() => { if (dest) updatePlaces((s) => addRecent(s, dest)); }, [dest]);
  // A trip that was on the screen when Android killed the app: offer to carry on (see core/trip.ts). Nothing is offered while a trip or destination is already set.
  const [resume, setResume] = useState<TripRecord | null>(null);
  useEffect(() => { loadTrip().then((t) => setResume((cur) => cur ?? t)); }, []);
  const resumeTrip = () => { if (!resume) return; setMode(resume.mode); setDest(resume.dest); setResume(null); };
  const dismissResume = () => { setResume(null); clearTrip(); };
  const said = useRef(new Set<string>());
  const posRef = useRef<Place | null>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const speed = useRef(0);
  const speedFilter = useRef(new SpeedFilter());
  // Free run (no destination): a distance goal, live numbers, a chime at the turn, a saved summary. All on this phone (core/run.ts).
  const [runGoal, setRunGoal] = useState(DEFAULT_GOAL_M);
  const runRef = useRef<RunTracker | null>(null), runPoints = useRef(0);
  const [runSt, setRunSt] = useState<RunStats | null>(null), running = !!runSt;
  const [runLine, setRunLine] = useState<[number, number][][]>([]); // the route so far, in pieces (a new piece after a GPS jump or a long gap)
  const [runCard, setRunCard] = useState<{ rec: RunRecord; saved: boolean } | null>(null);
  const [runs, setRuns] = useState<RunRecord[]>([]), [rows, setRows] = useState<Row[]>([]); // the newest 30 in full, and a small summary row for every run ever (the lifetime stats)
  const [weight, setWeight] = useState<number | null>(null);
  const [runPanel, setRunPanel] = useState<'none' | 'history' | 'weight'>('none');
  const [offer, setOffer] = useState<RunSnapshot | null>(null); // a run that was on when the app was killed
  useEffect(() => { loadRuns().then((p) => { setRuns(p.runs); setRows(p.rows); }); loadWeight().then(setWeight); loadActiveRun().then((s) => setOffer((cur) => (runRef.current ? cur : s))); }, []);
  const lastCheckpoint = useRef(0), lastNote = useRef(0);
  const runFix = useRef<(rt: RunTracker, ev: RunEvent[]) => void>(() => {});
  runFix.current = (rt, ev) => {
    const now = Date.now();
    if (ev.length) chimeAndSay(eventLines(ev)); // the chime, then the line for each event, in order
    if (ev.length || due(lastCheckpoint.current, now)) { lastCheckpoint.current = now; saveActiveRun(rt.snapshot(now)); } // from the fixes: timers stop with the screen off
    if (due(lastNote.current, now)) { lastNote.current = now; const st = rt.stats(now); tripService.show('Frost Nav run', `${fmtKm(st.distM)} · ${fmtTime(st.elapsedS)}`); }
    setRunSt(rt.stats(now));
    if (rt.pointCount !== runPoints.current) { runPoints.current = rt.pointCount; setRunLine(rt.segments.map((g) => g.slice())); }
  };
  const startRun = () => {
    if (runRef.current) return;
    if (offer) persistOffer(offer); // an interrupted run that was waiting is saved, not overwritten by the new checkpoint
    const rt = new RunTracker(runGoal, weight, Date.now()); runRef.current = rt; runPoints.current = 0; setRunLine([]); setRunCard(null); setRunPanel('none'); setMsg(''); setOffer(null); saveActiveRun(rt.snapshot(Date.now()));
    if (posRef.current) rt.feed({ lat: posRef.current.lat, lon: posRef.current.lon, t: Date.now() });
    runFix.current(rt, []);
  };
  const listRun = (rec: RunRecord) => { saveRun(rec); setRuns((l) => [rec, ...l.filter((x) => x.id !== rec.id)].slice(0, MAX_RUNS)); setRows((r) => addRow(r, rowOf(rec))); };
  const finishRun = () => {
    const rt = runRef.current; if (!rt) return;
    const rec = rt.summary(Date.now(), linesToString(rt.segments)), saved = rec.distM >= 50; // under 50 m is not a run
    runRef.current = null; setRunSt(null); setRunCard({ rec, saved }); clearActiveRun();
    if (saved) listRun(rec);
  };
  // After a kill: carry on from the last checkpoint, keep what was run, or drop it.
  const resumeRun = () => { if (!offer || runRef.current) return; const rt = RunTracker.restore(offer, weight, Date.now()); runRef.current = rt; runPoints.current = rt.pointCount; setRunLine(rt.segments.map((g) => g.slice())); setOffer(null); setRunCard(null); setRunPanel('none'); runFix.current(rt, []); };
  const persistOffer = (o: RunSnapshot) => { const r = finishedFromSnapshot(o, weight, linesToString(o.segments)); setOffer(null); if (r.saved) listRun(r.rec); return { ...r, segs: o.segments }; }; // the interrupted run, saved as it was at its last checkpoint
  const saveOffer = () => { if (!offer) return; const r = persistOffer(offer); clearActiveRun(); setRunLine(r.segs.map((g) => g.slice())); setRunCard({ rec: r.rec, saved: r.saved }); };
  const discardOffer = () => { setOffer(null); clearActiveRun(); };
  const finishRunRef = useRef(finishRun); finishRunRef.current = finishRun;
  const closeRunCard = () => { setRunCard(null); setRunLine([]); };
  const removeRun = (id: string) => { setRuns((l) => l.filter((x) => x.id !== id)); deleteRun(id); }; // the owner's own Delete: the full record and route go; the summary row stays, so the totals and bests never go down
  const changeWeight = (kg: number | null) => { setWeight(kg); runRef.current?.setWeight(kg); saveWeight(kg); };

  posRef.current = pos;
  const style = useMemo(() => JSON.stringify(navyStyle(config.tiles, config.glyphs)), []);

  // GPS: position, smoothed heading, speed. How hard it works depends on whether a trip is on and whether the app is in front (core/gps.ts).
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => { const s = AppState.addEventListener('change', (st) => setAppActive(st === 'active')); return () => s.remove(); }, []);
  const askedLocation = useRef(false);
  // Which way the map and the arrow point: compass and GPS course fused (core/orientation.ts). The screen is told at most about ten times a second.
  const fuser = useRef(new HeadingFuser()), published = useRef<{ h: number | null; t: number }>({ h: null, t: 0 });
  const [compassMsg, setCompassMsg] = useState<string | null>(null);
  const publishHeading = () => {
    const now = Date.now(), r = fuser.current.read(now);
    if (shouldPublish(published.current.h, published.current.t, r.heading, now)) { published.current = { h: r.heading, t: now }; setHeading(r.heading); setCourse(r.heading); }
    const note = compassNote(r); setCompassMsg((m) => (m === note ? m : note));
  };
  const plan = gpsPlan(!!route || running, appActive), planKey = JSON.stringify(plan);
  useEffect(() => {
    if (!plan.watch) return;
    let sub: Location.LocationSubscription | undefined;
    let compass: Location.LocationSubscription | undefined;
    let stopCompass: (() => void) | undefined;
    let gone = false;
    (async () => {
      // Ask only when not yet allowed, and only once per run: the permission screen itself makes the app inactive, which restarts this effect (a loop of screens).
      let ok = (await Location.getForegroundPermissionsAsync()).status === 'granted';
      if (!ok && !askedLocation.current) { askedLocation.current = true; ok = (await Location.requestForegroundPermissionsAsync()).status === 'granted'; }
      if (!ok) return setMsg('Location permission is needed');
      sub = await Location.watchPositionAsync({ accuracy: plan.accuracy === 'best' ? Location.Accuracy.BestForNavigation : Location.Accuracy.High, distanceInterval: plan.distanceInterval, timeInterval: plan.timeInterval }, (l) => {
        const fix: Fix = { lat: l.coords.latitude, lon: l.coords.longitude, t: Date.now() };
        speed.current = speedFilter.current.next(l.coords.speed, fix); // the phone's own reading, or worked out from the last two fixes when it gives none; a glitch or a jump is not shown
        setPos({ lat: l.coords.latitude, lon: l.coords.longitude });
        const rt = runRef.current; if (rt) runFix.current(rt, rt.feed({ lat: l.coords.latitude, lon: l.coords.longitude, t: Date.now(), accuracy: l.coords.accuracy, speed: l.coords.speed })); // a run counts only good fixes and drops jumps (core/run.ts)
        fuser.current.onGps(l.coords.heading, l.coords.speed, Date.now()); setSensorLocation(l.coords.latitude, l.coords.longitude, l.coords.altitude); publishHeading();
        setMsg((m) => (m === 'Waiting for GPS' ? '' : m));
      });
      if (gone) { sub.remove(); return; }
      // Slow or stopped: the GPS course is noise, so the map follows the phone's compass instead (fast rotation-vector sensor; the older expo compass when the phone has none).
      if (!plan.compass) return;
      const off = watchCompass((cs) => { fuser.current.onCompass(cs.deg, cs.accuracy, Date.now()); publishHeading(); });
      if (off) { if (gone) off(); else stopCompass = off; return; }
      try {
        const c = await Location.watchHeadingAsync((hd) => { fuser.current.onCompass(compassReading(hd.trueHeading, hd.magHeading), hd.accuracy, Date.now()); publishHeading(); });
        if (gone) c.remove(); else compass = c;
      } catch { /* no compass on this phone: GPS course only */ }
    })();
    return () => { gone = true; sub?.remove(); compass?.remove(); stopCompass?.(); };
  }, [planKey]);

  // Incoming links: geo:, google.navigation: and shares.
  useEffect(() => {
    const handle = async (url: string | null) => {
      if (!url) return;
      try {
        const req = parseIncoming(url);
        if (req?.dest) { setMode(req.mode); setDest(req.dest); }
        else if (req?.query) {
          const r = await searchPlaces(req.query, posRef.current);
          const best = autoPick(r);
          if (best) { setMode(req.mode); setDest(applyCorrection(best.place, corrRef.current)); }
          else if (!r[0]) setMsg(`No match for ${req.query}`);
          else if (tracker.current) setMsg(`${r[0].title}: ${r[0].inexact}. Your trip is unchanged.`);
          else { setMode(req.mode); setDest(null); setMsg(''); setQ(req.query); } // not the address asked for: show the list and let the person pick
        }
      } catch (e) { fail(e); }
    };
    Linking.getInitialURL().then(handle);
    const s = Linking.addEventListener('url', (e) => handle(e.url));
    return () => s.remove();
  }, []);

  // Search as you type (after a short pause).
  // One search for the typed text: a newer one cancels the older request, and the screen always says where it stands.
  const runSearch = (text: string) => {
    const tq = text.trim();
    clearTimeout(searchWait.current);
    searchCtl.current?.abort(); const ctl = (searchCtl.current = new AbortController());
    const id = searchSeq.current.next();
    setSstate({ q: tq, kind: 'searching' });
    searchPlaces(text, posRef.current, ctl.signal)
      .then((r) => { if (!searchSeq.current.isCurrent(id)) return; setResults(withCorrections(r)); setSstate({ q: tq, kind: 'done' }); if (searchFailed.current) { searchFailed.current = false; setMsg(''); setRetry(null); } }) // the signal is back: the old complaint goes
      .catch((e) => {
        if (!searchSeq.current.isCurrent(id)) return;
        if (e instanceof RateLimitedError) { setSstate({ q: tq, kind: 'busy' }); searchWait.current = setTimeout(() => { if (searchSeq.current.isCurrent(id)) runSearch(text); }, busyWaitMs(e.retryAfterS)); return; } // try again by itself: the line must not sit there for ever
        searchFailed.current = true; setSstate({ q: tq, kind: 'failed' });
        if (isOffline(describeFailure(e))) { setMsg(OFFLINE_SEARCH); setRetry(null); setResults(localMatches(text, places)); } else { setResults([]); fail(e, () => runSearch(text)); } // no connection: say so in one line, and Home, Work and recent places that match still show; any other failure: no old list under the new words, and a Retry
      });
  };
  useEffect(() => {
    clearTimeout(searchWait.current);
    if (!worthSearching(q)) { searchCtl.current?.abort(); searchSeq.current.next(); setResults([]); setSstate(null); return; }
    setSstate({ q: q.trim(), kind: 'searching' }); // "Searching…" shows from the first key, not only once the request is out
    const t = setTimeout(() => runSearch(q), SEARCH_DEBOUNCE_MS); // typing retries by itself
    return () => clearTimeout(t);
  }, [q]);

  // Route to a destination whenever we have both ends.
  useEffect(() => {
    const from = pos;
    if (!from || !dest || !optionsReady) return; // the stored options are read first (or the read timed out)
    const usedMode = mode, usedOptions = routeOptions;
    const go = () => { setRetry(null); const id = routeSeq.current.next(); fetchRoute([from, dest], usedMode, usedOptions).then((r) => { if (!routeSeq.current.isCurrent(id)) return; said.current.clear(); setMsg(''); setOffOptionsHint(false); setRoute(r); }).catch((e) => { if (routeSeq.current.isCurrent(id)) failRoute(e, go, usedMode, usedOptions); }); };
    go();
  }, [dest, mode, pos === null, routeOptions, optionsReady]); // a changed option re-plans the route

  // New route: start tracking it, and (driving) fetch the speed limits along it.
  const tracker = useRef<RouteTracker | null>(null);
  const [prog, setProg] = useState<Progress | null>(null);
  const [limits, setLimits] = useState<SpeedLimit[]>([]);
  const gate = useRef(new RerouteGate()), lastPromptAt = useRef(0); // when the voice last spoke a turn
  // With no GPS fix for a few seconds the arrow keeps going along the route at the last speed (core/deadReckon.ts), and eases back when fixes return.
  const dr = useRef(new DeadReckoner(0)), [drAlong, setDrAlong] = useState<number | null>(null);
  useEffect(() => { if (!route) return; const id = setInterval(() => { const a = dr.current.tick(Date.now()); setDrAlong((prev) => (prev === a ? prev : a)); }, 500); return () => clearInterval(id); }, [route]);
  useEffect(() => {
    signInGate.current.setTrip(!!route);
    if (route) { const end = route.shape[route.shape.length - 1]; saveTrip(makeTrip(mode, dest ?? route.target ?? { lat: end[1], lon: end[0], label: 'the start of your loop' }, Date.now())); } // so a kill does not lose it
    tracker.current = route ? new RouteTracker(route, TRACKER_DEFAULTS[mode]) : null;
    dr.current.reset(tracker.current?.totalM ?? 0); setDrAlong(null);
    setProg(null); setLimits([]);
    if (route && mode === 'drive') fetchLimits(route).then(setLimits).catch((e) => { if (describeFailure(e).signIn) fail(e); }); // no limits is fine, a dead login is not
  }, [route]);

  // Each GPS fix: progress along the route, arrival, off-route rerouting, voice.
  useEffect(() => {
    const t = tracker.current;
    if (!pos || !route || !t) return;
    const p = t.update(pos, Date.now(), speed.current, speed.current > 5 ? fuser.current.read(Date.now()).heading : null); // (a course only while moving: the fuser holds the GPS course then)
    setProg(p);
    if (p.state === 'on') dr.current.fix(p.alongM, speed.current, Date.now(), limitAt(limits, p.index));
    if (p.state === 'arrived') {
      say('You have arrived', true); // spoken once (the tracker reports arrival once), and not at all when Voice is off
      const label = dest?.label ?? route.target?.label ?? 'Your destination';
      const trip = formatTrip(tripStart.current ? (Date.now() - tripStart.current) / 1000 : route.timeS);
      if (dest) updatePlaces((s) => addRecent(s, dest)); // goes into the recent places
      tripStart.current = null; clearTrip();
      tracker.current = null; routeSeq.current.next(); setRoute(null); setDest(null); setMsg(''); setRetry(null);
      setArrivedCard({ label, trip, note: roadEndsNote(route), place: dest, at: posRef.current ?? pos }); tripEnded();
      return;
    }
    if (p.state === 'off' && gate.current.canStart(Date.now())) {
      gate.current.start();
      say('Rerouting.', true);
      const go = () => { const usedOptions = routeOptionsRef.current, id = routeSeq.current.next(); return fetchRoute([speed.current > 3 ? { ...pos, heading } : pos, ...(dest ? [dest] : loopRejoin(route.shape, t.cum, t.alongM))], mode, usedOptions) // (a loop goes back through what is left of it; a reroute keeps the saved route options)
        .then((r) => { gate.current.done(Date.now(), true); setOffline(false); if (!routeSeq.current.isCurrent(id)) return; said.current.clear(); setMsg(''); setRetry(null); setOffOptionsHint(false); setRoute(r); })
        .catch((e) => { gate.current.done(Date.now(), false, (e as { retryAfterS?: number }).retryAfterS ?? 0); if (routeSeq.current.isCurrent(id)) failRoute(e, () => { gate.current.reset(); go(); }, mode, usedOptions); }); }; // keeps the old route on screen
      go();
      return;
    }
    if (p.next) {
      const since = (Date.now() - lastPromptAt.current) / 1000, pr = nextPrompt(p.next, p.distToNextM, speed.current, said.current, p.then, since) ?? continuePrompt(p.next, p.distToNextM, said.current, since);
      if (pr) { lastPromptAt.current = Date.now(); say(pr.text, pr.at === 'now'); }
    }
  }, [pos]);

  // Arrival: a card with the place and trip time; it closes by itself after 8 s or on Done.
  const tripStart = useRef<number | null>(null);
  const [arrivedCard, setArrivedCard] = useState<{ label: string; trip: string; note: string | null; place: Place | null; at: { lat: number; lon: number } | null } | null>(null);
  // The arrival card stays until you tap Done, start another trip, or drive off (150 m from where you arrived).
  useEffect(() => { if (arrivedCard?.at && pos && movedOff(arrivedCard.at, pos)) setArrivedCard(null); }, [pos, arrivedCard]);
  useEffect(() => { if (route) { setArrivedCard(null); if (tripStart.current === null) tripStart.current = Date.now(); } }, [route]);
  const [menuOpen, setMenuOpen] = useState(false);
  const mapRef = useRef<MapRef>(null);
  const [topH, setTopH] = useState(0); // height of the top panel (route text, search): house numbers are not drawn under it
  const [kbdH, setKbdH] = useState(0), kbd = kbdH > 0; // the on-screen keyboard is up: sideways there is no room for the buttons as well
  useEffect(() => { const a = Keyboard.addListener('keyboardDidShow', (e) => setKbdH(Math.max(1, Math.round(e.endCoordinates.height)))), b = Keyboard.addListener('keyboardDidHide', () => setKbdH(0)); return () => { a.remove(); b.remove(); }; }, []);
  const [bottomH, setBottomH] = useState(110); // height of the bottom panel plus its margin: the speed sign and the menu sit above it, however big the text is
  const [voiceMuted, setVoiceMuted] = useState(false);
  useEffect(() => { initVoice().then(setVoiceMuted); }, []);
  const toggleVoice = () => { const m = !voiceMuted; setVoiceMuted(m); setMuted(m); };
  const navigating = !!route;
  useEffect(() => {
    tripService.keepScreenOn(screenStaysOn(navigating, mode, appActive));
    return () => tripService.keepScreenOn(false);
  }, [navigating, mode, appActive]);
  const drPoint = drAlong !== null && route && tracker.current && prog?.state === 'on' ? pointAlong(route.shape, tracker.current.cum, drAlong) : null; // no fix lately: the arrow is carried along the route
  const shown = drPoint ?? (pos && navigating && prog?.state === 'on' ? prog.snapped : pos); // while on the route the dot and camera sit on the line
  const kmh = Math.round(speed.current * 3.6);
  const lim = prog ? limitAt(limits, prog.index) : null;
  const over = overLimit(kmh, lim);
  const endTripRef = useRef<() => void>(() => {});
  const endTrip = () => { tripStart.current = null; clearTrip(); tracker.current = null; routeSeq.current.next(); setRoute(null); setDest(null); setMenuOpen(false); setMsg(''); tripEnded(); };
  endTripRef.current = endTrip;

  // While a trip is on, a foreground service keeps the GPS fixes coming with the screen off, and shows the next turn with a Stop button. It ends with the trip (End, arrival) and with the app.
  const notice = useRef(new NoticeThrottle());
  useEffect(() => {
    if (!route) { if (!runRef.current) tripService.stop(); notice.current.reset(); return; }
    let cancelled = false;
    askNotificationPermission().finally(() => { if (cancelled) return; const n = noticeText(dest?.label ?? route.target?.label, route.maneuvers[0] ?? null, null); notice.current.shouldSend(Date.now(), n.title + n.text); tripService.show(n.title, n.text); });
    return () => { cancelled = true; };
  }, [route]);
  useEffect(() => {
    if (!route || !prog || prog.state === 'arrived') return;
    const n = noticeText(dest?.label ?? route.target?.label, prog.next, prog.distToNextM);
    if (notice.current.shouldSend(Date.now(), n.title + n.text)) tripService.show(n.title, n.text);
  }, [prog]);
  useEffect(() => tripService.onStop(() => { endTripRef.current(); finishRunRef.current(); }), []);
  // A run keeps the same foreground service, so the GPS keeps coming with the screen off; the notice shows time and distance. The clock on the screen ticks every second.
  useEffect(() => {
    if (!running) { if (!route) tripService.stop(); return; }
    let cancelled = false;
    const note = () => { const st = runRef.current?.stats(Date.now()); if (st) { lastNote.current = Date.now(); tripService.show('Frost Nav run', `${fmtKm(st.distM)} · ${fmtTime(st.elapsedS)}`); } };
    askNotificationPermission().finally(() => { if (!cancelled) note(); });
    const id = setInterval(() => { const rt = runRef.current; if (rt) setRunSt(rt.stats(Date.now())); }, 1000); // the clock on the screen only (timers stop with the screen off)
    return () => { cancelled = true; clearInterval(id); };
  }, [running]);
  // Offline mid-trip: every 20 s one quiet look at the server; when it answers the note goes and a waiting reroute may go at once.
  useEffect(() => {
    if (!offline || !route) return;
    const id = setInterval(() => { checkSession().then((v) => { if (v === 'ok') { setOffline(false); gate.current.reset(); } else if (v === 'signin') requireSignIn(); }); }, 20000);
    return () => clearInterval(id);
  }, [offline, route]);

  // Only the part of the route still ahead is drawn: from your snapped position to the end (a new route starts whole).
  const destPin = destinationMarker(route?.shape, dest);
  const zoomBase = cameraZoom(FOLLOW.zoom[mode], dest?.street && prog ? prog.remainingM : null); // close to a numbered address the camera comes in far enough to show house numbers
  const zoomNow = fitZoom(zoomBase, shown, destPin, cameraBearing(heading, northUp), width, height, land ? 28 : topH, land ? 0 : bottomH); // within 200 m the camera backs off just enough to keep the pin in view
  const ahead = route ? (prog && tracker.current ? remainingLine(route.shape, tracker.current.cum, prog.alongM, prog.snapped) : route.shape) : null;
  // The speed sign steps aside (to the left, or fades) when the destination pin comes up under it.
  const [pinPx, setPinPx] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!destPin || !navigating || mode !== 'drive' || !mapRef.current) { setPinPx(null); return; }
    let dead = false;
    mapRef.current.project([destPin.lon, destPin.lat]).then((p) => { if (!dead) setPinPx({ x: p[0], y: p[1] }); }, () => { if (!dead) setPinPx(null); });
    return () => { dead = true; };
  }, [shown?.lat, shown?.lon, destPin?.lat, destPin?.lon, zoomNow, heading, mode, navigating]);
  const signSide = speedSignSide(pinPx, width, height, land ? 0 : bottomH, 20, 90, 16, mapLeft);
  const signBottom = land ? 12 + LANDSCAPE_CREDIT_H : bottomH + 16;
  const runPieces = runLine.filter((g) => g.length > 1);
  const runData = runPieces.length ? { type: 'Feature' as const, properties: {}, geometry: { type: 'MultiLineString' as const, coordinates: runPieces } } : { type: 'FeatureCollection' as const, features: [] };
  // Run setup (distance, Start run, My runs). Upright it sits in the bottom panel; sideways that panel would be taller than the screen, so the setup takes the top column (the loops and Paste place step aside in Run mode).
  const landRun = land && mode === 'run';
  const runSetupBody = (
    <View style={{ gap: space.choiceGap }}>
      {!!msg && landRun && <Text style={s.sub}>{msg}</Text>}
      <RunGoal goalM={runGoal} onGoal={setRunGoal} compact={landRun} />
      <View style={s.row}>
        <Pressable onPress={startRun} accessibilityRole="button" accessibilityLabel="Start run, no destination" style={[s.chip, s.endBtn]}><Text style={s.endText}>Start run</Text></Pressable>
        <Pressable onPress={() => setRunPanel('history')} accessibilityRole="button" accessibilityLabel="Your past runs" style={s.chip}><Text style={s.chipText}>My runs</Text></Pressable>
      </View>
    </View>
  );
  const runTop = running && runSt ? <RunLive st={runSt} weighed={weight !== null} /> : runCard ? <RunSummary rec={runCard.rec} saved={runCard.saved} onDone={closeRunCard} /> : runPanel === 'history' ? <RunHistory runs={runs} rows={rows} onDelete={removeRun} onClose={() => setRunPanel('none')} /> : runPanel === 'weight' ? <WeightEditor weight={weight} onSave={changeWeight} onClose={() => setRunPanel('none')} /> : offer ? <RunInterrupted snap={offer} onResume={resumeRun} onSave={saveOffer} onDiscard={discardOffer} /> : landRun && !navigating && !arrivedCard && !kbd && !results.length && !(resume && !dest) && !pick && !undo ? runSetupBody : null;
  const searchRow = searchRowText(q, sstate, results.length);
  const runSheet = !!runCard || !!offer || runPanel !== 'none'; // a finish card, history or the weight editor: sideways it has the whole column
  const line = ahead && ahead.length > 1
    ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: ahead } }
    : { type: 'FeatureCollection' as const, features: [] };

  return (
    <View style={s.root}>
      <Map ref={mapRef} style={s.map} mapStyle={style} attribution={false} logo={false} compass={false} onDidFailLoadingMap={() => { mapFailed.current = true; if (tracker.current) setOffline(true); else setMsg('The map could not load. Check your connection.'); verifyLogin(true); }} onDidFinishRenderingMapFully={() => { if (mapFailed.current) { mapFailed.current = false; setMsg(''); } }}>
        {shown && <Camera center={[shown.lon, shown.lat]} zoom={zoomNow} pitch={FOLLOW.pitch} bearing={cameraBearing(heading, northUp)} padding={followPadding(height, width)} duration={200} easing="linear" />}
        {/* Route layers and the arrow are always mounted, in this order, so the arrow is always drawn above the route line. */}
        {(
          <GeoJSONSource id="route" data={line}>
            <Layer id="route-glow" type="line" paint={{ 'line-color': ROUTE_GLOW, 'line-width': 26, 'line-blur': 10, 'line-opacity': 0.45 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
            <Layer id="route-casing" type="line" paint={{ 'line-color': c.navy, 'line-width': 15 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
            <Layer id="route-line" type="line" paint={{ 'line-color': ROUTE_COLOR, 'line-width': 9 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          </GeoJSONSource>
        )}
        <GeoJSONSource id="runtrack" data={runData}>
          <Layer id="runtrack-casing" type="line" paint={{ 'line-color': c.navy, 'line-width': 11 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          <Layer id="runtrack-line" type="line" paint={{ 'line-color': c.ok, 'line-width': 6 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
        </GeoJSONSource>
        {destPin && (
          <Marker id="dest" lngLat={[destPin.lon, destPin.lat]} anchor="bottom">
            <View style={s.pinWrap} accessible={false} importantForAccessibility="no-hide-descendants">
              {!!destPin.text && <View style={s.pinLabel}><Text style={s.pinLabelText}>{destPin.text}</Text></View>}
              <View style={s.pinDot} />
            </View>
          </Marker>
        )}
        <HouseNumbers center={shown} zoom={zoomNow} bearing={cameraBearing(heading, northUp)} width={width} height={height} mapRef={mapRef} topPx={land ? 28 : topH} bottomPx={land ? 0 : bottomH} leftPx={mapLeft} />
        <PuckLayers target={shown} heading={course} zoom={zoomNow} />
      </Map>

      <View style={[s.top, land ? { top: 28, width: colW, maxHeight: Math.max(120, height - 30 - LANDSCAPE_CREDIT_H - (kbd ? kbdH + 32 : results.length > 0 || arrivedCard || pick || undo || (resume && !dest) || runSheet ? 0 : bottomH - 18)) } : { right: space.pad, maxHeight: Math.max(140, height - bottomH - 48 - 12) }]} onLayout={(e) => setTopH(Math.round(e.nativeEvent.layout.y + e.nativeEvent.layout.height))}>
        <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {runTop}
        {!runTop && (<>
        {!navigating && !(land && arrivedCard) && ( // (sideways the arrival card has the column to itself)
          <>
            <TextInput style={s.search} accessibilityLabel="Search address or place" placeholder="Search address or place" placeholderTextColor={c.placeholder} value={q} onChangeText={setQ} onSubmitEditing={() => { if (worthSearching(q)) runSearch(q); }} autoCorrect={false} returnKeyType="search" disableFullscreenUI />
            {!!searchRow && <Text style={s.sub} accessibilityLiveRegion="polite">{searchRow}</Text>}
            {!!results.length && (
              <ScrollView style={{ maxHeight: Math.round(height * 0.5) }} keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator>
            {results.map((r, i) => (
              <Pressable key={i} style={s.result} onPress={() => chooseDest(r.place)} accessibilityRole="button" accessibilityLabel={resultLabel(r.title, r.subtitle, r.distM !== undefined ? formatDistance(r.distM) : undefined)}>
                <View style={s.resultRow}>
                  <Text style={[s.resultTitle, { flex: 1 }]} numberOfLines={2}>{r.title}</Text>
                  {r.distM !== undefined && <Text style={s.resultDist}>{formatDistance(r.distM)}</Text>}
                </View>
                {!!r.subtitle && <Text style={s.resultSub}>{r.subtitle}</Text>}
              </Pressable>
            ))}
              </ScrollView>
            )}
            {!q && !results.length && (
              <>
                <View style={s.row}>
                  {(['home', 'work'] as const).map((slot) => (
                    <Pressable key={slot} onPress={() => slotTap(slot)} onLongPress={() => (places[slot] ? setPick(slot) : startSaving(slot))} accessibilityRole="button" accessibilityLabel={places[slot] ? `${slotName(slot)}, tap to go there, hold for change or remove` : `${slotName(slot)} is not set, tap to set it`} style={[s.chip, saving === slot && { borderColor: c.iceDeep }]}>
                      <Text style={s.chipText}>{slotName(slot)}{places[slot] ? '' : ' (set)'}</Text>
                    </Pressable>
                  ))}
                </View>
                {!!pick && (
                  <View style={s.row}>
                    <Text style={[s.sub, { alignSelf: 'center' }]} numberOfLines={1}>{refLabel(places, pick) ?? ''}</Text>
                    <Pressable onPress={() => removeSaved(pick)} accessibilityRole="button" accessibilityLabel={`Remove ${refLabel(places, pick) ?? 'this place'}`} style={s.chip}><Text style={s.chipText}>Remove</Text></Pressable>
                    {(pick === 'home' || pick === 'work') && <Pressable onPress={() => { const k = pick; setPick(null); startSaving(k); }} accessibilityRole="button" accessibilityLabel={`Change ${slotName(pick)}`} style={s.chip}><Text style={s.chipText}>Change</Text></Pressable>}
                    <Pressable onPress={() => setPick(null)} accessibilityRole="button" accessibilityLabel="Cancel" style={s.chip}><Text style={s.chipText}>Cancel</Text></Pressable>
                  </View>
                )}
                {!!undo && (
                  <View style={s.row}>
                    <Text style={[s.sub, { alignSelf: 'center' }]} numberOfLines={1} accessibilityLiveRegion="polite">Removed {undo.label}</Text>
                    <Pressable onPress={undoRemove} accessibilityRole="button" accessibilityLabel={`Undo, put back ${undo.label}`} style={s.chip}><Text style={s.chipText}>Undo</Text></Pressable>
                  </View>
                )}
                {places.recent.slice(0, 5).map((r, i) => (
                  <Pressable key={`${r.lat},${r.lon}`} style={s.result} onPress={() => { setPick(null); chooseDest(toPlace(r)); }} onLongPress={() => setPick({ recent: i })} accessibilityRole="button" accessibilityLabel={`Recent place, ${r.label}, tap to go there, hold to remove`}>
                    <Text style={s.resultTitle}>{r.label}</Text>
                  </Pressable>
                ))}
              </>
            )}
          </>
        )}
        {!!resume && !navigating && !dest && (
          <View>
            <Text style={s.instr}>{resumeText(resume)}</Text>
            <View style={[s.row, { marginTop: 8 }]}>
              <Pressable onPress={resumeTrip} accessibilityRole="button" accessibilityLabel="Resume the trip" style={[s.chip, s.endBtn]}><Text style={s.endText}>Resume</Text></Pressable>
              <Pressable onPress={dismissResume} accessibilityRole="button" accessibilityLabel="Forget the trip" style={s.chip}><Text style={s.chipText}>No thanks</Text></Pressable>
            </View>
          </View>
        )}
        {arrivedCard ? (
          <View accessibilityLiveRegion="polite">
            <Text style={s.instr}>Arrived</Text>
            <Text style={s.sub}>{arrivedCard.label}</Text>
            <Text style={s.sub}>Trip time {arrivedCard.trip}</Text>
            {!!arrivedCard.note && <Text style={s.sub}>{arrivedCard.note}</Text>}
            {!!arrivedCard.place?.street && !!pos && canMove(arrivedCard.place, pos.lat, pos.lon) && (
              <Pressable onPress={() => { const pl = arrivedCard.place!; const n = setCorrection(corrRef.current, pl, pos.lat, pos.lon, Date.now()); storeCorrections(n); setArrivedCard({ ...arrivedCard, label: `${arrivedCard.label} saved here` }); }} accessibilityRole="button" accessibilityLabel="Wrong spot? This is the real house. Save my position as this address" style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}><Text style={s.chipText}>Wrong spot? Save here</Text></Pressable>
            )}
            <Pressable onPress={() => setArrivedCard(null)} accessibilityRole="button" accessibilityLabel="Done" style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}><Text style={s.chipText}>Done</Text></Pressable>
          </View>
        ) : route?.maneuvers.length ? <Text style={s.instr} accessibilityLiveRegion="polite">{prog?.next ? bannerText(prog.next, prog.distToNextM, route.maneuvers[route.maneuvers.indexOf(prog.next) - 1]) : route.maneuvers[0].text}</Text> : (results.length && !msg) || (land && !msg) || (searchRow && !msg) ? null : <Text style={s.instr} accessibilityLiveRegion="polite">{msg || 'Pick a mode, share a place to Frost Nav, or start a loop'}</Text>}
        {route && <Text style={s.sub} accessibilityLiveRegion="polite" accessibilityLabel={prog ? turnLabel(prog.distToNextM, prog.remainingM, arrivalAhead(prog.next, prog.distToNextM)) : undefined}>{prog ? tripLine(prog.next, prog.distToNextM, prog.remainingM) : `${(route.distanceM / 1000).toFixed(1)} km, ${Math.round(route.timeS / 60)} min`}</Text>}
        {!!route && mode === 'drive' && <Pressable onPress={() => setOptionsOpen((o) => !o)} accessibilityRole="button" accessibilityLabel="Route options" accessibilityState={{ expanded: optionsOpen }} style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}><Text style={s.chipText}>Route options</Text></Pressable>}
        {!!route && mode === 'drive' && !!routeOptionsChip(routeOptions) && <Text style={s.optionChip} accessibilityLiveRegion="polite">{routeOptionsChip(routeOptions)}</Text>}
        {!!route && !!roadEndsNote(route) && <Text style={s.sub}>{roadEndsNote(route)}</Text>}
        {route && prog?.state === 'off' && !msg && <Text style={s.sub}>Off route, finding a new one</Text>}
        {route && offline && <Text style={s.sub} accessibilityLiveRegion="polite">{OFFLINE_NOTE}</Text>}
        {!!route && !!msg && msg !== 'You have arrived' && <Text style={s.sub}>{msg}</Text>}
        {route && dest?.corrected && <Text style={s.sub}>{CORRECTION_TAG}</Text>}
        {!!retry && <Pressable onPress={() => { setMsg(''); retry(); setRetry(null); }} accessibilityRole="button" accessibilityLabel="Retry" style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}><Text style={s.chipText}>Retry</Text></Pressable>}
        {offOptionsHint && <Pressable onPress={turnRouteOptionsOff} accessibilityRole="button" accessibilityLabel="Turn route options off and find a route" style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}><Text style={s.chipText}>Turn route options off</Text></Pressable>}
        </>)}
        </ScrollView>
      </View>

      {compassMsg && (
        <View style={[s.compassNote, { bottom: signBottom }, land && { left: mapLeft }]} accessible accessibilityLiveRegion="polite" accessibilityLabel={compassMsg}>
          <Text style={s.compassNoteText}>{compassMsg}</Text>
        </View>
      )}

      {mode === 'drive' && navigating && (
        <View style={[s.limit, over && s.limitOver, { bottom: signBottom }, signSide === 'left' ? { left: space.pad + mapLeft } : { right: space.pad }, signSide === 'faded' && { opacity: 0.35 }]} pointerEvents={signSide === 'faded' ? 'none' : 'auto'} accessible accessibilityLabel={speedSignLabel(lim ?? null, kmh, over)}>
          <Text style={s.limitNum} maxFontSizeMultiplier={1.2}>{lim ?? '--'}</Text>
          <Text style={[s.limitSub, over && s.limitSubOver]} maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{kmh} km/h</Text>
        </View>
      )}

      {menuOpen && (
        <View style={[s.menu, { bottom: land ? 12 + LANDSCAPE_CREDIT_H : bottomH + 16 }]} accessibilityViewIsModal>
          <Pressable onPress={() => { setMenuOpen(false); setOptionsOpen(true); }} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>Route options</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); setPlaces(clearPlaces()); wipePlaces(); }} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>Clear saved places</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); setRunPanel('weight'); }} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>My weight for calories</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); setCorrections(emptyCorrections()); wipeCorrections(); }} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>Clear my pin corrections</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); Linking.openURL(GNAF_LICENCE_URL).catch(() => {}); }} accessibilityRole="link" style={s.menuItem}><Text style={s.menuText}>Address data licence</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); Linking.openURL(OVERTURE_LICENCE_URL).catch(() => {}); }} accessibilityRole="link" style={s.menuItem}><Text style={s.menuText}>Business data licence</Text></Pressable>
          <Pressable onPress={() => { setMenuOpen(false); logout().then(onLoggedOut); }} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>Sign out</Text></Pressable>
          <Pressable onPress={() => setMenuOpen(false)} accessibilityRole="button" style={s.menuItem}><Text style={s.menuText}>Close</Text></Pressable>
        </View>
      )}

      <View style={[s.bottom, land && (kbd || results.length > 0 || !!arrivedCard || !!pick || !!undo || (!!resume && !dest) || runSheet) && { display: 'none' }, land ? { bottom: 12 + LANDSCAPE_CREDIT_H - 6, width: colW, maxHeight: Math.round(height * 0.6) } : { right: space.pad, maxHeight: Math.round(height * 0.5) }]} onLayout={(e) => setBottomH(Math.round(e.nativeEvent.layout.height) + 24)}>
        <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: space.choiceGap }}>
        {navigating && !!dest?.street && (
          <View style={{ gap: space.choiceGap }}>
            <Pressable onPress={() => setMoveOpen((o) => !o)} accessibilityRole="button" accessibilityLabel="Wrong spot? Move pin" accessibilityState={{ expanded: moveOpen }} style={[s.chip, { alignSelf: 'flex-start' }]}><Text style={s.chipText}>Wrong spot? Move pin</Text></Pressable>
            {moveOpen && (
              <View style={{ gap: space.choiceGap }}>
                <View style={s.row}>
                  {MOVE_STEPS.map((m) => (
                    <Pressable key={m} onPress={() => setMoveStep(m)} accessibilityRole="button" accessibilityLabel={`Step ${m} metres`} accessibilityState={{ selected: moveStep === m }} style={[s.chip, moveStep === m && s.chipOn]}><Text style={[s.chipText, moveStep === m && s.chipTextOn]}>{m} m</Text></Pressable>
                  ))}
                  {!!dest.corrected && <Pressable onPress={resetPin} accessibilityRole="button" accessibilityLabel="Reset pin to the address data's place" style={s.chip}><Text style={s.chipText}>Reset pin</Text></Pressable>}
                </View>
                <View style={s.row}>
                  {DIRECTIONS.map((d) => (
                    <Pressable key={d.id} onPress={() => moveBy(d.east * moveStep, d.north * moveStep)} accessibilityRole="button" accessibilityLabel={moveLabel(d.label, moveStep)} style={s.chip}><Text style={s.chipText}>{d.label}</Text></Pressable>
                  ))}
                </View>
              </View>
            )}
          </View>
        )}
        {navigating || running ? (
          <View style={s.row}>
            <Pressable onPress={navigating ? endTrip : finishRun} accessibilityRole="button" accessibilityLabel={navigating ? 'End trip' : 'Finish run'} style={[s.chip, s.endBtn]}><Text style={s.endText}>{navigating ? 'End' : 'Finish'}</Text></Pressable>
            <Pressable onPress={() => setNorthUp((n) => !n)} accessibilityLabel={northLabel(northUp)} accessibilityRole="button" accessibilityState={{ selected: northUp }} style={[s.chip, northUp && s.chipOn]}><Text style={[s.chipText, northUp && s.chipTextOn]}>{northUp ? 'North up' : 'Heading up'}</Text></Pressable>
            <Pressable onPress={toggleVoice} accessibilityLabel={voiceLabel(voiceMuted)} accessibilityRole="button" style={s.chip}><Text style={s.chipText}>{voiceMuted ? 'Voice off' : 'Voice on'}</Text></Pressable>
            <Pressable onPress={() => setMenuOpen((o) => !o)} accessibilityRole="button" accessibilityLabel="Menu" accessibilityState={{ expanded: menuOpen }} style={s.chip}><Text style={s.chipText}>Menu</Text></Pressable>
          </View>
        ) : (
          <>
            <View style={s.row}>
              {MODES.map((m) => (
                <Pressable key={m} onPress={() => setMode(m)} accessibilityRole="button" accessibilityLabel={modeLabel(m)} accessibilityState={{ selected: mode === m }} style={[s.chip, mode === m && s.chipOn]}>
                  <Text style={[s.chipText, mode === m && s.chipTextOn]}>{m}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => setNorthUp((n) => !n)} accessibilityLabel={northLabel(northUp)} accessibilityRole="button" accessibilityState={{ selected: northUp }} style={[s.chip, northUp && s.chipOn]}><Text style={[s.chipText, northUp && s.chipTextOn]}>{northUp ? 'North up' : 'Heading up'}</Text></Pressable>
            </View>
            <View style={s.row}>
              {mode !== 'run' && LOOPS.map((d) => (
                <Pressable key={d} disabled={!pos} accessibilityRole="button" accessibilityLabel={loopLabel(d)} accessibilityState={{ disabled: !pos }} onPress={() => { if (!pos) return; const lm: Mode = mode === 'drive' ? 'run' : mode; setMode(lm); const go = () => { const id = routeSeq.current.next(); fetchLoop(pos, d, heading, lm).then((r) => { if (!routeSeq.current.isCurrent(id)) return; said.current.clear(); setDest(null); setMsg(''); setRetry(null); setRoute(r); }).catch((e) => { if (routeSeq.current.isCurrent(id)) fail(e, go); }); }; go(); }} style={s.chip}>
                  <Text style={s.chipText}>{d / 1000} km loop</Text>
                </Pressable>
              ))}
              {mode !== 'run' && <Pressable accessibilityRole="button" accessibilityLabel="Paste place from the clipboard" onPress={async () => { const r = pasted(await Clipboard.getStringAsync()); if (r && 'dest' in r) chooseDest(r.dest); else if (r) { setMsg(''); setQ(r.search); } else setMsg('No place found on the clipboard'); }} style={s.chip}>
                <Text style={s.chipText}>Paste place</Text>
              </Pressable>}
              <Pressable onPress={() => setMenuOpen((o) => !o)} accessibilityRole="button" accessibilityLabel="Menu" accessibilityState={{ expanded: menuOpen }} style={s.chip}><Text style={s.chipText}>Menu</Text></Pressable>
            </View>
            {mode === 'run' && !land && <View style={s.runPanel}>{runSetupBody}</View>}
          </>
        )}
        {mode === 'drive' && (
          <>
            <View style={s.row}>
              <Pressable onPress={() => setOptionsOpen((o) => !o)} accessibilityRole="button" accessibilityLabel="Route options, avoid tolls, motorways or unpaved roads" accessibilityState={{ expanded: optionsOpen }} style={[s.chip, anyRouteOption(routeOptions) && s.chipOn]}>
                <Text style={[s.chipText, anyRouteOption(routeOptions) && s.chipTextOn]}>Route options</Text>
              </Pressable>
            </View>
            {optionsOpen && (
              <View style={s.optionsPanel}>
                {ROUTE_OPTION_ROWS.map((row) => (
                  <View key={row.key} style={s.optionRow}>
                    <View style={s.optionText}>
                      <Text style={s.optionLabel}>{row.label}</Text>
                      <Text style={s.optionHelp}>{row.help}</Text>
                    </View>
                    <Switch value={routeOptions[row.key]} onValueChange={(v) => updateRouteOptions((o) => ({ ...o, [row.key]: v }))} accessibilityLabel={row.label} trackColor={{ false: c.panel, true: c.iceDeep }} thumbColor={c.ice} />
                  </View>
                ))}
              </View>
            )}
          </>
        )}
        </ScrollView>
        {!land && <Text style={s.credit} maxFontSizeMultiplier={1.3}>{OSM_CREDIT} · {GNAF_CREDIT} · {OVERTURE_CREDIT}</Text>}
      </View>
      {land && <Text style={[s.credit, { position: 'absolute', left: space.pad, bottom: 16, maxWidth: width - space.pad * 2 - 130 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.3}>{OSM_CREDIT} · {GNAF_CREDIT} · {OVERTURE_CREDIT}</Text>}
    </View>
  );
}

// Text follows the phone's font size, up to double: past that the panels would run off the screen.
(Text as any).defaultProps = { ...(Text as any).defaultProps, maxFontSizeMultiplier: 2 };

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.navy },
  map: { flex: 1 },
  top: { position: 'absolute', top: 48, left: space.pad, backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.card, padding: space.cardPad },
  search: { backgroundColor: c.navy, borderColor: c.panel, borderWidth: 1, borderRadius: radius.input, color: c.ice, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginBottom: 8, minHeight: TOUCH_MIN_DP },
  result: { paddingVertical: 8, borderTopColor: c.panel, borderTopWidth: 1, minHeight: TOUCH_MIN_DP, justifyContent: 'center' },
  resultRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  resultDist: { color: c.iceDeep, fontSize: 13, fontWeight: '600' },
  resultTitle: { color: c.ice, fontSize: 16, fontWeight: '600' },
  resultSub: { color: c.muted, fontSize: 13 },
  instr: { color: c.ice, fontSize: 20, fontWeight: '700' },
  sub: { color: c.muted, fontSize: 14, marginTop: 4 },
  runPanel: { backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.card, padding: space.cardPad }, // the run setup sits on a panel, not straight on the map
  bottom: { position: 'absolute', bottom: 24, left: space.pad, gap: space.choiceGap },
  row: { flexDirection: 'row', gap: space.choiceGap, flexWrap: 'wrap' },
  chip: { backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.pill, paddingVertical: 10, paddingHorizontal: 16, minHeight: TOUCH_MIN_DP, justifyContent: 'center' },
  chipOn: { backgroundColor: c.iceDeep },
  chipText: { color: c.iceLine, fontSize: 14, fontWeight: '600', textTransform: 'capitalize' },
  chipTextOn: { color: c.navy },
  optionChip: { color: c.iceLine, fontSize: 13, fontWeight: '600', alignSelf: 'flex-start', backgroundColor: c.navy, borderColor: c.panel, borderWidth: 1, borderRadius: radius.pill, paddingVertical: 3, paddingHorizontal: 10, marginTop: 6, overflow: 'hidden' },
  optionsPanel: { backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.card, padding: space.cardPad, gap: space.cardGap },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH_MIN_DP },
  optionText: { flex: 1 },
  optionLabel: { color: c.ice, fontSize: 16, fontWeight: '600' },
  optionHelp: { color: c.muted, fontSize: 13 },
  // Speed sign in the Frost palette: navy disc, ice-blue ring, white limit; over the limit the ring and speed turn soft red.
  limit: { position: 'absolute', minWidth: 72, minHeight: 72, paddingHorizontal: 8, borderRadius: 36, backgroundColor: c.navy, borderColor: c.iceDeep, borderWidth: 5, alignItems: 'center', justifyContent: 'center' },
  limitOver: { borderColor: c.error },
  limitNum: { color: '#ffffff', fontSize: 24, fontWeight: '800' },
  limitSub: { color: c.iceLine, fontSize: 10, marginTop: -2 },
  limitSubOver: { color: c.error, fontWeight: '700' },
  pinWrap: { alignItems: 'center' },
  pinLabel: { backgroundColor: c.navy, borderColor: c.ice, borderWidth: 2, borderRadius: radius.card, paddingVertical: 2, paddingHorizontal: 8, marginBottom: 2 },
  pinLabelText: { color: c.ice, fontWeight: '700', fontSize: 15 },
  pinDot: { width: 16, height: 16, borderRadius: 8, backgroundColor: ROUTE_COLOR, borderColor: c.navy, borderWidth: 3 },
  compassNote: { position: 'absolute', left: space.pad, maxWidth: '60%', backgroundColor: c.navy, borderColor: c.panel, borderWidth: 1, borderRadius: radius.card, paddingVertical: 6, paddingHorizontal: 10 },
  compassNoteText: { color: c.muted, fontSize: 13 },
  endBtn: { backgroundColor: c.iceDeep, paddingHorizontal: 28 },
  endText: { color: c.navy, fontSize: 16, fontWeight: '700' },
  menu: { position: 'absolute', right: space.pad, backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.card, padding: 6 },
  menuItem: { paddingVertical: 12, paddingHorizontal: 20, minHeight: TOUCH_MIN_DP, justifyContent: 'center' },
  menuText: { color: c.ice, fontSize: 16 },
  // the credit sits on the map, so it gets its own dark background: grey text on a bright map is unreadable in daylight
  credit: { color: c.muted, fontSize: 12, textAlign: 'center', backgroundColor: c.navy, borderRadius: radius.pill, paddingVertical: 3, paddingHorizontal: 10, alignSelf: 'center', overflow: 'hidden' },
});

export default function App() {
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  useEffect(() => { loadSession().then((x) => setState(x ? 'in' : 'out')); }, []);
  if (state === 'loading') return <View style={{ flex: 1, backgroundColor: c.navy }} />;
  return state === 'in' ? <Main onLoggedOut={() => setState('out')} /> : <LoginScreen onDone={() => setState('in')} />;
}

