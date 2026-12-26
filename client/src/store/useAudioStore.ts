import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CommentaryLanguage } from '../audio/localizedCommentary';

export interface AudioPrefsState {
  audioUnlocked: boolean;
  masterMuted: boolean;
  commentaryEnabled: boolean;
  ambienceEnabled: boolean;
  sfxEnabled: boolean;
  commentaryVolume: number;
  crowdVolume: number;
  effectsVolume: number;
  language: CommentaryLanguage;

  setAudioUnlocked: (unlocked: boolean) => void;
  toggleMasterMute: () => void;
  toggleCommentary: () => void;
  toggleAmbience: () => void;
  toggleSfx: () => void;
  setCommentaryVolume: (v: number) => void;
  setCrowdVolume: (v: number) => void;
  setEffectsVolume: (v: number) => void;
  setLanguage: (lang: CommentaryLanguage) => void;
}

export const useAudioStore = create<AudioPrefsState>()(
  persist(
    (set) => ({
      audioUnlocked: false,
      masterMuted: false,
      commentaryEnabled: true,
      ambienceEnabled: true,
      sfxEnabled: true,
      commentaryVolume: 0.85,
      crowdVolume: 0.3,
      effectsVolume: 0.65,
      language: 'en-IN',

      setAudioUnlocked: (unlocked) => set({ audioUnlocked: unlocked }),
      toggleMasterMute: () => set((s) => ({ masterMuted: !s.masterMuted })),
      toggleCommentary: () => set((s) => ({ commentaryEnabled: !s.commentaryEnabled })),
      toggleAmbience: () => set((s) => ({ ambienceEnabled: !s.ambienceEnabled })),
      toggleSfx: () => set((s) => ({ sfxEnabled: !s.sfxEnabled })),
      setCommentaryVolume: (v) => set({ commentaryVolume: Math.max(0, Math.min(1, v)) }),
      setCrowdVolume: (v) => set({ crowdVolume: Math.max(0, Math.min(1, v)) }),
      setEffectsVolume: (v) => set({ effectsVolume: Math.max(0, Math.min(1, v)) }),
      setLanguage: (language) => set({ language }),
    }),
    {
      name: 'krikbuzz-audio-prefs-v1',
      // Never persist `audioUnlocked` because browser autoplay requires a fresh gesture each session.
      partialize: (state) => ({
        masterMuted: state.masterMuted,
        commentaryEnabled: state.commentaryEnabled,
        ambienceEnabled: state.ambienceEnabled,
        sfxEnabled: state.sfxEnabled,
        commentaryVolume: state.commentaryVolume,
        crowdVolume: state.crowdVolume,
        effectsVolume: state.effectsVolume,
        language: state.language,
      }),
    }
  )
);
