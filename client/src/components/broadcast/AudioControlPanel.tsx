import { Headphones, Mic, MicOff, Play, Sparkles, Volume2, VolumeX, Waves } from 'lucide-react';
import {
  COMMENTARY_LANGUAGES,
  type CommentaryLanguage,
} from '../../audio/localizedCommentary';
import { useAudioStore } from '../../store/useAudioStore';
import { Badge } from '../ui/Badge';

interface AudioControlPanelProps {
  onEnableAudio: () => void;
  onPreviewVoice?: (language: CommentaryLanguage, previewText: string) => void;
  liveCaption?: string | null;
  note?: string;
}

export function AudioControlPanel({
  onEnableAudio,
  onPreviewVoice,
  liveCaption,
  note,
}: AudioControlPanelProps) {
  const {
    audioUnlocked,
    masterMuted,
    commentaryEnabled,
    ambienceEnabled,
    sfxEnabled,
    commentaryVolume,
    crowdVolume,
    effectsVolume,
    language,
    toggleMasterMute,
    toggleCommentary,
    toggleAmbience,
    toggleSfx,
    setCommentaryVolume,
    setCrowdVolume,
    setEffectsVolume,
    setLanguage,
  } = useAudioStore();

  const activeLangMeta =
    COMMENTARY_LANGUAGES.find((item) => item.code === language) ?? COMMENTARY_LANGUAGES[0];

  return (
    <div className="stadium-glass space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Headphones className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-extrabold tracking-wider text-white uppercase">
            Stadium Audio &amp; Commentary
          </span>
          <Badge variant="green">{activeLangMeta.shortLabel}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!audioUnlocked ? (
            <button
              type="button"
              onClick={onEnableAudio}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/25 transition hover:bg-emerald-400"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Enable Stadium Audio
            </button>
          ) : (
            <Badge variant={masterMuted ? 'red' : 'green'}>
              {masterMuted ? 'Muted' : 'Audio Active'}
            </Badge>
          )}

          <button
            type="button"
            onClick={toggleMasterMute}
            aria-label={masterMuted ? 'Unmute all audio' : 'Mute all audio'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
              masterMuted
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                : 'border-slate-700 bg-black/40 text-slate-200 hover:border-emerald-400/50'
            }`}
          >
            {masterMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            {masterMuted ? 'Unmute' : 'Mute'}
          </button>
        </div>
      </div>

      {/* Indian Commentary Language Selector + Voice Preview */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Commentary language">
          {COMMENTARY_LANGUAGES.map((opt) => {
            const active = opt.code === language;
            return (
              <button
                key={opt.code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setLanguage(opt.code)}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                  active
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-700/80 bg-black/35 text-slate-300 hover:border-emerald-400/40 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {onPreviewVoice && (
          <button
            type="button"
            onClick={() => onPreviewVoice(activeLangMeta.code, activeLangMeta.previewText)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <Play className="h-3 w-3 fill-current" />
            Preview Voice
          </button>
        )}
      </div>

      {/* Independent Toggles & Volume Sliders */}
      <div className="grid gap-3 border-t border-slate-800/80 pt-3 md:grid-cols-3">
        {/* Commentary */}
        <div className="space-y-1.5 rounded-xl border border-slate-800/80 bg-black/35 p-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={toggleCommentary}
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${
                commentaryEnabled ? 'text-emerald-300' : 'text-slate-500'
              }`}
            >
              {commentaryEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
              Commentary {commentaryEnabled ? 'ON' : 'OFF'}
            </button>
            <span className="font-mono text-[10px] text-slate-400">
              {Math.round(commentaryVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={commentaryVolume}
            aria-label="Commentary volume"
            onChange={(e) => setCommentaryVolume(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-emerald-400"
          />
        </div>

        {/* Stadium Crowd Ambience */}
        <div className="space-y-1.5 rounded-xl border border-slate-800/80 bg-black/35 p-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={toggleAmbience}
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${
                ambienceEnabled ? 'text-emerald-300' : 'text-slate-500'
              }`}
            >
              <Waves className="h-3.5 w-3.5" />
              Crowd Ambience {ambienceEnabled ? 'ON' : 'OFF'}
            </button>
            <span className="font-mono text-[10px] text-slate-400">
              {Math.round(crowdVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={crowdVolume}
            aria-label="Crowd volume"
            onChange={(e) => setCrowdVolume(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-emerald-400"
          />
        </div>

        {/* Sound Effects */}
        <div className="space-y-1.5 rounded-xl border border-slate-800/80 bg-black/35 p-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={toggleSfx}
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${
                sfxEnabled ? 'text-emerald-300' : 'text-slate-500'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Sound FX {sfxEnabled ? 'ON' : 'OFF'}
            </button>
            <span className="font-mono text-[10px] text-slate-400">
              {Math.round(effectsVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={effectsVolume}
            aria-label="Sound effects volume"
            onChange={(e) => setEffectsVolume(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-emerald-400"
          />
        </div>
      </div>

      {/* Synchronized Live Spoken Commentary Ticker */}
      {liveCaption && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 motion-safe:animate-pulse" />
          <span className="font-medium">{liveCaption}</span>
        </div>
      )}

      {note && <p className="text-[11px] text-slate-400">{note}</p>}
    </div>
  );
}
