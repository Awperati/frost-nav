# expo-doctor, 25 Nov 2026 (after adding expo-file-system and expo-asset)

19 of 20 checks pass.

- expo-file-system ~58.0.14 matches SDK 58 and is not flagged.
- expo-asset ~58.0.21 was a missing peer of expo-audio (needed to play assets/chime.wav). Added, with its config plugin.
- Still failing, and unchanged by the run work: typescript is 5.9.3, Expo SDK 58 expects ~6.0.3. A TypeScript major upgrade is a separate job.
