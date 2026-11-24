// House numbers on the map from zoom 17: small labels, one per address point in view, from our own address index (G-NAF). Nothing third-party.
// Below zoom 17 this does nothing at all (no requests, no timers, no views), so a zoomed-out map costs nothing extra.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Marker, type MapRef } from '@maplibre/maplibre-react-native';
import { fetchAddresses } from './api';
import { c } from './theme';
import { cellsFor, inFreeArea, missingCells, pickLabels, showsNumbers, viewBox, type Pt } from './core/houseLabels';

export default function HouseNumbers({ center, zoom, bearing, width, height, mapRef, topPx, bottomPx, leftPx = 0 }: { center: { lat: number; lon: number } | null; zoom: number; bearing: number; width: number; height: number; mapRef: React.RefObject<MapRef | null>; topPx: number; bottomPx: number; /** sideways: the column of panels on the left */ leftPx?: number }) {
  const on = !!center && showsNumbers(zoom);
  const have = useRef(new Map<string, Pt[]>()), failed = useRef(new Map<string, number>()), loading = useRef(new Set<string>());
  const [version, setVersion] = useState(0);
  // the position to the nearest ~5 m and the turn to 5 degrees: a 1 Hz GPS fix does not redraw the labels every time
  const lat = center ? Math.round(center.lat * 20000) / 20000 : 0, lon = center ? Math.round(center.lon * 20000) / 20000 : 0, brg = Math.round(bearing / 5) * 5;
  useEffect(() => {
    if (!on) return;
    const cells = cellsFor(viewBox({ lat, lon }, zoom, width, height));
    for (const k of missingCells(cells.map((x) => x.key), have.current, failed.current, Date.now())) {
      if (loading.current.has(k) || loading.current.size >= 4) continue;
      const cell = cells.find((x) => x.key === k)!; loading.current.add(k);
      fetchAddresses(cell.box).then((pts) => { have.current.set(k, pts); }).catch(() => { failed.current.set(k, Date.now()); }) // a failure is quiet: no numbers, try again in a minute
        .finally(() => { loading.current.delete(k); setVersion((v) => v + 1); });
    }
  }, [on, lat, lon, Math.floor(zoom), width, height]);
  const labels = useMemo(() => {
    if (!on) return [];
    const pts: Pt[] = []; for (const arr of have.current.values()) pts.push(...arr);
    return pickLabels(pts, { lat, lon }, zoom, brg, width * 1.4, height * 1.6);
  }, [on, lat, lon, zoom, brg, width, height, version]);
  // Numbers that would sit under the panels (route text on top, buttons below) are left out: where each one is on screen is asked of the map itself.
  const [clear, setClear] = useState<Pt[] | null>(null);
  useEffect(() => {
    if (!on || labels.length === 0) { setClear(null); return; }
    let gone = false;
    Promise.all(labels.map((l) => mapRef.current!.project([l.lon, l.lat]))).then((px) => { if (!gone) setClear(labels.filter((_, i) => inFreeArea({ x: px[i][0], y: px[i][1] }, width, height, topPx, bottomPx, 10, leftPx))); }).catch(() => { if (!gone) setClear(null); }); // no answer from the map: show them all
    return () => { gone = true; };
  }, [labels, topPx, bottomPx, leftPx, width, height]);
  if (!on) return null;
  return (
    <>
      {(clear ?? labels).map((l) => (
        <Marker key={`${l.hn}|${l.lat}|${l.lon}`} id={`hn-${l.hn}-${l.lat}-${l.lon}`} lngLat={[l.lon, l.lat]} anchor="center">
          <View style={s.tag} accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none"><Text style={s.text}>{l.hn}</Text></View>
        </Marker>
      ))}
    </>
  );
}
const s = StyleSheet.create({
  tag: { backgroundColor: 'rgba(8, 22, 38, 0.78)', borderRadius: 6, paddingHorizontal: 4, paddingVertical: 1 },
  text: { color: c.ice, fontSize: 12, fontWeight: '700' },
});
