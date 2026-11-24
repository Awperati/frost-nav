// The "me" arrow. It glides between GPS fixes and has its own state, so the rest of the screen is not redrawn 20 times a second.
// It is mounted after the route layers and never unmounted, so it always draws above the route line (and above labels and buildings).
import React, { useEffect, useRef, useState } from 'react';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { c } from './theme';
import type { Place } from './core/intents';
import { arrowPolygon, glideMs, lerpHeading, lerpPlace, metersPerPixel } from './core/puck';

const ARROW_PX = 46; // tip to tail on screen
const STEP_MS = 50;  // about 20 updates a second while gliding

export default function PuckLayers({ target, heading, zoom }: { target: Place | null; heading: number; zoom: number }) {
  const [shown, setShown] = useState<{ at: Place; h: number } | null>(null);
  const cur = useRef<{ at: Place; h: number } | null>(null);
  const lastFix = useRef(0);

  useEffect(() => {
    if (!target) { cur.current = null; setShown(null); return; }
    const now = Date.now();
    const from = cur.current;
    const dur = glideMs(now - lastFix.current);
    lastFix.current = now;
    if (!from) { cur.current = { at: target, h: heading }; setShown(cur.current); return; }
    const start = now;
    const timer = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / dur);
      cur.current = { at: lerpPlace(from.at, target, t), h: lerpHeading(from.h, heading, t) };
      setShown(cur.current);
      if (t >= 1) clearInterval(timer);
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [target?.lat, target?.lon, heading]);

  const data = shown
    ? { type: 'FeatureCollection' as const, features: [arrowPolygon(shown.at, shown.h, ARROW_PX * metersPerPixel(zoom, shown.at.lat))] }
    : { type: 'FeatureCollection' as const, features: [] };
  return (
    <GeoJSONSource id="me" data={data}>
      <Layer id="me-fill" type="fill" paint={{ 'fill-color': c.ice, 'fill-opacity': 1 }} />
      <Layer id="me-outline" type="line" paint={{ 'line-color': c.navy, 'line-width': 3 }} layout={{ 'line-join': 'round' }} />
    </GeoJSONSource>
  );
}
