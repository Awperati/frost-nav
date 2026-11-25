// The free-run screens: goal slider, live numbers, finish card, history, weight. Pure display; App.tsx owns the state and the GPS.
import React, { useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { c, radius, space } from './theme';
import { TOUCH_MIN_DP } from './core/a11y';
import { GOAL_MAX_M, GOAL_MIN_M, GOAL_PRESETS_M, GOAL_STEP_M, clampGoal, fmtGoal, fmtKcal, fmtKm, fmtPace, fmtTime, fracToGoal, goalToFrac, goalWords, kmSpoken, paceSpoken, parseWeight, phaseLabel, sliderLabel, timeSpoken, type RunRecord, type RunStats } from './core/run';
import { fmtDate, linesFromString, totals } from './core/runHistory';
import type { RunSnapshot } from './core/run';
import { bestList, computeStats, olderRows, rowId, type Row, type Stats } from './core/runStats';

/** A slider that a thumb can drag, a tap on the track can set, and TalkBack can step (increase / decrease). */
export function GoalSlider({ goalM, onGoal }: { goalM: number; onGoal: (m: number) => void }) {
  const [w, setW] = useState(0); const wRef = useRef(0); wRef.current = w; const cb = useRef(onGoal); cb.current = onGoal;
  const set = (x: number) => { if (wRef.current > 0) cb.current(fracToGoal(x / wRef.current)); };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => set(e.nativeEvent.locationX), onPanResponderMove: (e) => set(e.nativeEvent.locationX),
  })).current;
  const f = goalToFrac(goalM);
  return (
    <View
      style={s.sliderHit} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}
      accessible accessibilityRole="adjustable" accessibilityLabel={sliderLabel(goalM)} accessibilityValue={{ min: GOAL_MIN_M / 1000, max: GOAL_MAX_M / 1000, now: goalM / 1000, text: fmtGoal(goalM) }}
      accessibilityHint="Swipe up or down to change it by half a kilometre" accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'increment') onGoal(clampGoal(goalM + GOAL_STEP_M)); else if (e.nativeEvent.actionName === 'decrement') onGoal(clampGoal(goalM - GOAL_STEP_M)); }}
    >
      <View style={s.track} pointerEvents="none"><View style={[s.fill, { width: `${f * 100}%` }]} /></View>
      <View style={[s.thumb, { left: Math.max(0, Math.min(w, f * w)) - 14 }]} pointerEvents="none" />
    </View>
  );
}

/** Goal choice: presets, slider, the words. The Start button lives in App's bottom row. */
export function RunGoal({ goalM, onGoal, compact }: { goalM: number; onGoal: (m: number) => void; compact?: boolean }) {
  // compact (sideways, little height): the chosen distance sits on the presets row and the explaining line is left out, so Start run stays on screen.
  return (
    <View style={{ gap: space.choiceGap }}>
      <View style={[s.row, compact && { alignItems: 'center' }]}>
        {GOAL_PRESETS_M.map((m) => (
          <Pressable key={m} onPress={() => onGoal(m)} accessibilityRole="button" accessibilityLabel={`Set the run to ${fmtGoal(m)}`} accessibilityState={{ selected: goalM === m }} style={[s.chip, goalM === m && s.chipOn]}><Text style={[s.chipText, goalM === m && s.chipTextOn]}>{fmtGoal(m)}</Text></Pressable>
        ))}
        {compact && <Text style={[s.bigGoal, { fontSize: 28, lineHeight: 34 }]} importantForAccessibility="no">{fmtGoal(goalM)}</Text>}
      </View>
      {!compact && <Text style={s.bigGoal} importantForAccessibility="no">{fmtGoal(goalM)}</Text>}
      <GoalSlider goalM={goalM} onGoal={onGoal} />
      {!compact && <Text style={s.sub}>{goalWords(goalM)}</Text>}
    </View>
  );
}

const Stat = ({ label, value, spoken, big }: { label: string; value: string; spoken?: string; big?: boolean }) => (
  <View style={s.stat} accessible accessibilityLabel={`${label}, ${spoken ?? value}`}><Text style={s.statLabel}>{label}</Text><Text style={big ? s.statBig : s.statVal} numberOfLines={1} adjustsFontSizeToFit>{value}</Text></View>
);

/** Live numbers while running: time, distance, pace now and on average, calories. */
export function RunLive({ st, weighed }: { st: RunStats; weighed: boolean }) {
  return (
    <View style={{ gap: space.choiceGap }}>
      <Text style={s.instr} accessibilityLiveRegion="polite" accessibilityLabel={`${phaseLabel(st)}`} numberOfLines={2}>{st.done ? 'Goal reached. Finish when you are ready.' : st.turned ? `Heading back. ${fmtKm(Math.max(0, st.totalM - st.distM))} to go` : `${fmtKm(Math.max(0, st.turnAtM - st.distM))} to the turn`}</Text>
      <View style={s.grid}>
        <Stat label="Time" value={fmtTime(st.elapsedS)} spoken={timeSpoken(st.elapsedS)} big /><Stat label="Distance" value={fmtKm(st.distM)} spoken={kmSpoken(st.distM)} big />
        <Stat label="Pace now" value={`${fmtPace(st.paceNowSPerKm)} /km`} spoken={paceSpoken(st.paceNowSPerKm)} /><Stat label="Average pace" value={`${fmtPace(st.paceAvgSPerKm)} /km`} spoken={paceSpoken(st.paceAvgSPerKm)} />
      </View>
      <Text style={s.sub}>{weighed ? fmtKcal(st.kcal) : 'Add your weight (Menu) for calories'}</Text>
    </View>
  );
}

/** A tiny sketch of the run: the saved line as dots in a small box (no map is needed). */
export function Sketch({ line, size = 72 }: { line: string; size?: number }) {
  const segs = linesFromString(line), flat = segs.flat(); if (flat.length < 2) return <View style={{ width: size, height: size }} />;
  const c0 = Math.cos((flat[0][1] * Math.PI) / 180), xs = flat.map((p) => p[0] * c0), ys = flat.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), span = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 1e-9), pad = 6, k = (size - pad * 2) / span;
  const px = (p: [number, number]) => ({ x: pad + (p[0] * c0 - x0) * k, y: size - pad - (p[1] - y0) * k });
  const dots: React.ReactElement[] = []; let key = 0;
  // each piece is drawn along its own points only: nothing joins one piece to the next
  segs.forEach((g, gi) => g.forEach((p, i) => {
    const b = px(p), a = i ? px(g[i - 1]) : b, n = i ? Math.min(40, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3)) : 1;
    for (let j = 1; j <= n; j++) { const x = a.x + ((b.x - a.x) * j) / n, y = a.y + ((b.y - a.y) * j) / n; dots.push(<View key={key++} style={[s.dot, { left: x - 1.5, top: y - 1.5 }, gi === 0 && i === 0 && s.dotStart]} />); }
  }));
  return <View style={{ width: size, height: size }} importantForAccessibility="no-hide-descendants">{dots}</View>;
}

/** The finish card. */
export function RunSummary({ rec, saved, onDone }: { rec: RunRecord; saved: boolean; onDone: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: space.choiceGap }}>
      <Text style={s.instr}>Run finished</Text>
      <View style={s.summaryRow}>
        <Sketch line={rec.line} />
        <View style={s.grid}><Stat label="Distance" value={fmtKm(rec.distM)} spoken={kmSpoken(rec.distM)} big /><Stat label="Time" value={fmtTime(rec.timeS)} spoken={timeSpoken(rec.timeS)} big /><Stat label="Average pace" value={`${fmtPace(rec.avgPaceSPerKm)} /km`} spoken={paceSpoken(rec.avgPaceSPerKm)} /><Stat label="Calories" value={rec.kcal === null ? 'add weight' : `about ${rec.kcal}`} spoken={rec.kcal === null ? 'not known, add your weight in the menu' : `about ${rec.kcal} kilocalories`} /></View>
      </View>
      <Text style={s.sub}>{saved ? 'Saved on this phone.' : 'Too short to save.'}</Text>
      <Pressable onPress={onDone} accessibilityRole="button" accessibilityLabel="Done" style={[s.chip, { alignSelf: 'flex-start' }]}><Text style={s.chipText}>Done</Text></Pressable>
    </View>
  );
}

/** A run that was on when the app was closed or killed: carry on, keep what was run, or throw it away. */
export function RunInterrupted({ snap, onResume, onSave, onDiscard }: { snap: RunSnapshot; onResume: () => void; onSave: () => void; onDiscard: () => void }) {
  const elapsed = (snap.savedAt - snap.startedAt) / 1000;
  return (
    <View style={{ gap: space.choiceGap }} accessibilityLiveRegion="polite">
      <Text style={s.instr}>Your run was interrupted</Text>
      <Text style={s.sub}>{fmtKm(snap.dist)} in {fmtTime(elapsed)}, {fmtDate(snap.savedAt)}. Carry on, save what you ran, or drop it.</Text>
      <View style={s.row}>
        <Pressable onPress={onResume} accessibilityRole="button" accessibilityLabel={`Carry on the run, ${kmSpoken(snap.dist)} so far`} style={[s.chip, s.chipOn]}><Text style={[s.chipText, s.chipTextOn]}>Carry on</Text></Pressable>
        <Pressable onPress={onSave} accessibilityRole="button" accessibilityLabel="Save the run as it was" style={s.chip}><Text style={s.chipText}>Save it</Text></Pressable>
        <Pressable onPress={onDiscard} accessibilityRole="button" accessibilityLabel="Drop the run" style={s.chip}><Text style={s.chipText}>Drop it</Text></Pressable>
      </View>
    </View>
  );
}

/** Lifetime totals and personal bests (worked out from the summary rows of every run ever). */
export function StatsCard({ st }: { st: Stats }) {
  const bests = bestList(st), plural = (n: number) => `${n} run${n === 1 ? '' : 's'}`;
  const line1 = `${plural(st.runs)} · ${fmtKm(st.distM)} · ${fmtTime(st.movingS)} moving`;
  const kc = st.kcalRuns === 0 ? null : `about ${st.kcal} kcal${st.kcalRuns < st.runs ? ` (${plural(st.kcalRuns)} with your weight set)` : ''}`;
  return (
    <View style={s.stat} accessible accessibilityLabel={['Lifetime', `${plural(st.runs)}, ${kmSpoken(st.distM)}, ${timeSpoken(st.movingS)} moving`, kc ?? '', st.longest ? `Longest run ${kmSpoken(st.longest.distM)}, ${fmtDate(st.longest.at)}` : '', ...bests.map((b) => `Fastest ${fmtGoal(b.goalM)} run, ${paceSpoken(b.paceS)}, ${fmtDate(b.at)}`), st.lastBestAt ? `Latest best on ${fmtDate(st.lastBestAt)}` : ''].filter(Boolean).join('. ')}>
      <Text style={s.statLabel}>Lifetime</Text>
      <Text style={s.statVal}>{line1}</Text>
      {kc !== null && <Text style={s.sub}>{kc}</Text>}
      {!!st.longest && <Text style={s.sub}>Longest {fmtKm(st.longest.distM)} · {fmtDate(st.longest.at)}</Text>}
      {bests.map((b) => <Text key={b.goalM} style={s.sub}>Fastest {fmtGoal(b.goalM)}: {fmtPace(b.paceS)} /km · {fmtDate(b.at)}</Text>)}
      {!!st.lastBestAt && <Text style={s.sub}>Latest best {fmtDate(st.lastBestAt)}</Text>}
    </View>
  );
}

/** Past runs, newest first. */
export function RunHistory({ runs, rows, onDelete, onClose }: { runs: RunRecord[]; rows: Row[]; onDelete: (id: string) => void; onClose: () => void }) {
  const t = totals(runs), stats = computeStats(rows), older = olderRows(rows, new Set(runs.map((r) => r.id)), 30), olderCount = rows.length - runs.length;
  return (
    <View style={{ gap: space.choiceGap }}>
      <Text style={s.instr}>Your runs</Text>
      {stats.runs > 0 && <StatsCard st={stats} />}
      <Text style={s.sub}>{t.count ? `${t.count} run${t.count === 1 ? '' : 's'}, ${fmtKm(t.distM)}, ${fmtTime(t.timeS)}. Kept on this phone only.` : 'No runs yet. Kept on this phone only.'}</Text>
      {runs.map((r) => (
        <View key={r.id} style={s.histRow}>
          <Sketch line={r.line} size={56} />
          <View style={{ flex: 1 }} accessible accessibilityLabel={`${fmtDate(r.startedAt)}, ${kmSpoken(r.distM)}, ${timeSpoken(r.timeS)}, average pace ${paceSpoken(r.avgPaceSPerKm)}${r.kcal === null ? '' : `, about ${r.kcal} kilocalories`}`}>
            <Text style={s.histTitle}>{fmtDate(r.startedAt)}</Text>
            <Text style={s.sub}>{fmtKm(r.distM)} · {fmtTime(r.timeS)} · {fmtPace(r.avgPaceSPerKm)} /km{r.kcal === null ? '' : ` · about ${r.kcal} kcal`}</Text>
          </View>
          <Pressable onPress={() => onDelete(r.id)} accessibilityRole="button" accessibilityLabel={`Delete the run on ${fmtDate(r.startedAt)}`} style={[s.chip, s.small]}><Text style={s.chipText}>Delete</Text></Pressable>
        </View>
      ))}
      {older.length > 0 && (
        <View style={{ gap: 2 }}>
          <Text style={s.histTitle}>Older runs</Text>
          <Text style={s.sub}>Only the newest 30 keep their route. These keep their numbers and count in your totals.</Text>
          {older.map((r) => <Text key={rowId(r)} style={s.sub} accessible accessibilityLabel={`${fmtDate(r[0])}, ${kmSpoken(r[2])}, ${timeSpoken(r[3])} moving, average pace ${paceSpoken(r[4])}`}>{fmtDate(r[0])} · {fmtKm(r[2])} · {fmtTime(r[3])} · {fmtPace(r[4])} /km</Text>)}
          {olderCount > older.length && <Text style={s.sub}>and {olderCount - older.length} more</Text>}
        </View>
      )}
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close your runs" style={[s.chip, { alignSelf: 'flex-start' }]}><Text style={s.chipText}>Close</Text></Pressable>
    </View>
  );
}

/** Weight for the calorie estimate: asked once, kept on the phone only. */
export function WeightEditor({ weight, onSave, onClose }: { weight: number | null; onSave: (kg: number | null) => void; onClose: () => void }) {
  const [text, setText] = useState(weight === null ? '' : String(weight)); const kg = parseWeight(text);
  return (
    <View style={{ gap: space.choiceGap }}>
      <Text style={s.instr}>Your weight</Text>
      <Text style={s.sub}>Used only for the calorie estimate. Kept on this phone only. Calories are always "about".</Text>
      <TextInput style={s.input} accessibilityLabel="Your weight in kilograms" placeholder="Weight in kg" placeholderTextColor={c.placeholder} value={text} onChangeText={setText} keyboardType="decimal-pad" maxLength={6} disableFullscreenUI />
      {!!text && kg === null && <Text accessibilityLiveRegion="polite" style={[s.sub, { color: c.error }]}>Enter 30 to 250 kg</Text>}
      <View style={s.row}>
        <Pressable onPress={() => { if (kg !== null) { onSave(kg); onClose(); } }} disabled={kg === null} accessibilityRole="button" accessibilityLabel="Save weight" accessibilityState={{ disabled: kg === null }} style={[s.chip, s.chipOn, kg === null && { opacity: 0.5 }]}><Text style={[s.chipText, s.chipTextOn]}>Save</Text></Pressable>
        {weight !== null && <Pressable onPress={() => { onSave(null); onClose(); }} accessibilityRole="button" accessibilityLabel="Forget my weight" style={s.chip}><Text style={s.chipText}>Forget it</Text></Pressable>}
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel" style={s.chip}><Text style={s.chipText}>Cancel</Text></Pressable>
      </View>
    </View>
  );
}

export const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.choiceGap, flexWrap: 'wrap' },
  chip: { backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.pill, paddingVertical: 10, paddingHorizontal: 16, minHeight: TOUCH_MIN_DP, justifyContent: 'center' },
  small: { paddingHorizontal: 12 },
  chipOn: { backgroundColor: c.iceDeep },
  chipText: { color: c.iceLine, fontSize: 14, fontWeight: '600', textTransform: 'capitalize' },
  chipTextOn: { color: c.navy },
  instr: { color: c.ice, fontSize: 20, fontWeight: '700' },
  sub: { color: c.muted, fontSize: 14, marginTop: 2 },
  bigGoal: { color: c.ice, fontSize: 28, fontWeight: '800' },
  sliderHit: { height: TOUCH_MIN_DP, justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, backgroundColor: c.panel, overflow: 'hidden' },
  fill: { height: 8, backgroundColor: c.iceDeep },
  thumb: { position: 'absolute', top: (TOUCH_MIN_DP - 28) / 2, width: 28, height: 28, borderRadius: 14, backgroundColor: c.ice, borderColor: c.iceDeep, borderWidth: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.choiceGap, flex: 1 },
  stat: { minWidth: 96, flexGrow: 1, flexBasis: '40%', backgroundColor: c.navy, borderColor: c.panel, borderWidth: 1, borderRadius: radius.input, paddingVertical: 6, paddingHorizontal: 10 },
  statLabel: { color: c.muted, fontSize: 12 },
  statVal: { color: c.ice, fontSize: 20, fontWeight: '700' },
  statBig: { color: c.ice, fontSize: 28, fontWeight: '800' },
  summaryRow: { flexDirection: 'row', gap: space.choiceGap, alignItems: 'flex-start' },
  dot: { position: 'absolute', width: 3, height: 3, borderRadius: 1.5, backgroundColor: c.iceDeep },
  dotStart: { backgroundColor: c.ok, width: 5, height: 5, borderRadius: 2.5 },
  histRow: { flexDirection: 'row', gap: space.choiceGap, alignItems: 'center', borderTopColor: c.panel, borderTopWidth: 1, paddingTop: 6 },
  histTitle: { color: c.ice, fontSize: 16, fontWeight: '600' },
  input: { backgroundColor: c.navy, borderColor: c.panel, borderWidth: 1, borderRadius: radius.input, color: c.ice, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: TOUCH_MIN_DP },
});
