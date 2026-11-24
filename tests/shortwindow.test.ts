import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Split-screen or a big font makes the window short. The top panel (with the Resume question) must not run into the bottom buttons.
describe('the top panel in a short window', () => {
  const app = readFileSync(join(process.cwd(), 'App.tsx'), 'utf8');
  it('is capped above the bottom panel and scrolls when it does not fit', () => {
    expect(app).toContain('maxHeight: Math.max(140, height - bottomH - 48 - 12)');
    expect(app).toContain('<ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>');
    expect(app).toContain('        </ScrollView>\n      </View>\n\n      {compassMsg && (');
  });
  it('the bottom panel is capped at half the window and scrolls too, so the two never need more room than there is', () => {
    expect(app).toContain('{ right: space.pad, maxHeight: Math.round(height * 0.5) }]} onLayout={(e) => setBottomH(');
    expect(app).toContain('contentContainerStyle={{ gap: space.choiceGap }}>');
    expect(app).toContain("        </ScrollView>\n        {!land && <Text style={s.credit}"); // the map credit stays in view, outside the scroll
  });
});
