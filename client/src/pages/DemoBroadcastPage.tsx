import { ArrowLeft, MessageSquareText, Pause, Play, Radio, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CricketAudioEventType } from '../audio/commentaryQueue';
import { CommentaryVoiceController } from '../audio/commentaryVoice';
import {
  buildLocalizedCommentary,
  type CommentaryLanguage,
} from '../audio/localizedCommentary';
import { StadiumAudioEngine } from '../audio/stadiumAudioEngine';
import { AudioControlPanel } from '../components/broadcast/AudioControlPanel';
import { BroadcastAlertBanner } from '../components/broadcast/BroadcastAlertBanner';
import { CurrentOverStrip } from '../components/broadcast/CurrentOverStrip';
import { MatchIntelligenceCharts } from '../components/broadcast/MatchIntelligenceCharts';
import { PlayerAvatar } from '../components/players/PlayerAvatar';
import { TeamLogo } from '../components/players/TeamLogo';
import { Badge } from '../components/ui/Badge';
import {
  computeDemoSnapshot,
  DEMO_BALL_SCRIPT,
  formatDemoOvers,
  type DemoComputedBall,
} from '../data/demoBroadcastMatch';
import { useAudioStore } from '../store/useAudioStore';

function mapDemoBallToAudioType(ball: DemoComputedBall, isMatchWon: boolean): CricketAudioEventType {
  if (isMatchWon) return 'MATCH_WIN';
  if (ball.isWicket) return 'WICKET';
  if (ball.extraType === 'WIDE') return 'WIDE';
  if (ball.extraType === 'NO_BALL') return 'NO_BALL';
  if (ball.batterRuns === 6) return 'SIX';
  if (ball.batterRuns === 4) return 'FOUR';
  if (ball.batterRuns === 3) return 'TRIPLE';
  if (ball.batterRuns === 2) return 'DOUBLE';
  if (ball.batterRuns === 1) return 'SINGLE';
  return 'DOT';
}

const TICK_INTERVAL_MS = 3000;

export function DemoBroadcastPage() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [liveCaption, setLiveCaption] = useState<string | null>(null);
  const [flashClass, setFlashClass] = useState('');

  const audioPrefs = useAudioStore();
  const sfxEngineRef = useRef<StadiumAudioEngine | null>(null);
  const voiceRef = useRef<CommentaryVoiceController | null>(null);

  const snapshot = useMemo(() => computeDemoSnapshot(step), [step]);

  // Initialize & cleanly dispose audio resources on leave.
  useEffect(() => {
    const sfx = new StadiumAudioEngine();
    const voice = new CommentaryVoiceController((caption) => setLiveCaption(caption));
    sfxEngineRef.current = sfx;
    voiceRef.current = voice;

    return () => {
      voice.reset();
      sfx.dispose();
      sfxEngineRef.current = null;
      voiceRef.current = null;
    };
  }, []);

  // Keep engine & voice controller synced with user preferences.
  useEffect(() => {
    sfxEngineRef.current?.applySettings({
      masterMuted: audioPrefs.masterMuted,
      ambienceEnabled: audioPrefs.ambienceEnabled,
      sfxEnabled: audioPrefs.sfxEnabled,
      crowdVolume: audioPrefs.crowdVolume,
      effectsVolume: audioPrefs.effectsVolume,
    });
    voiceRef.current?.applySettings({
      enabled: audioPrefs.commentaryEnabled,
      masterMuted: audioPrefs.masterMuted,
      volume: audioPrefs.commentaryVolume,
    });
  }, [
    audioPrefs.masterMuted,
    audioPrefs.ambienceEnabled,
    audioPrefs.sfxEnabled,
    audioPrefs.crowdVolume,
    audioPrefs.effectsVolume,
    audioPrefs.commentaryEnabled,
    audioPrefs.commentaryVolume,
  ]);

  // Trigger audio + visual celebration on each newly arrived delivery.
  useEffect(() => {
    const ball = snapshot.latestBall;
    if (!ball) return;

    const audioType = mapDemoBallToAudioType(ball, snapshot.score >= snapshot.target);
    const eventKey = `demo-ind-eng:${ball.seq}`;

    if (audioType === 'SIX') {
      setFlashClass('ring-2 ring-yellow-300/70 shadow-[0_0_50px_rgba(250,204,21,0.35)]');
    } else if (audioType === 'FOUR') {
      setFlashClass('ring-2 ring-emerald-400/70 shadow-[0_0_45px_rgba(52,211,153,0.3)]');
    } else if (audioType === 'WICKET') {
      setFlashClass('ring-2 ring-rose-500/70 shadow-[0_0_50px_rgba(244,63,94,0.35)]');
    } else {
      setFlashClass('');
    }

    const localizedText = buildLocalizedCommentary(audioPrefs.language, {
      type: audioType,
      batterName: ball.batterName,
      bowlerName: ball.bowlerName,
      runs: ball.totalRuns,
      englishFallback: ball.commentary,
      wicketText: ball.wicketText,
    });

    sfxEngineRef.current?.playEvent(audioType);
    voiceRef.current?.enqueue({
      eventKey,
      text: localizedText,
      type: audioType,
      volume: audioPrefs.commentaryVolume,
      language: audioPrefs.language,
    });

    const timer = window.setTimeout(() => setFlashClass(''), 1400);
    return () => window.clearTimeout(timer);
  }, [snapshot.latestBall?.seq, snapshot.score, snapshot.target, audioPrefs.commentaryVolume, audioPrefs.language]);

  const handleEnableAudio = async () => {
    const unlocked = (await sfxEngineRef.current?.unlock()) ?? false;
    audioPrefs.setAudioUnlocked(unlocked);
  };

  const handlePreviewVoice = async (lang: CommentaryLanguage, text: string) => {
    const unlocked = (await sfxEngineRef.current?.unlock()) ?? false;
    if (unlocked) audioPrefs.setAudioUnlocked(true);
    voiceRef.current?.preview(lang, text);
  };

  useEffect(() => {
    if (!playing || snapshot.isFinished) return;
    const timer = window.setTimeout(() => {
      setStep((prev) => Math.min(prev + 1, DEMO_BALL_SCRIPT.length));
    }, TICK_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [playing, step, snapshot.isFinished]);

  const handleReset = () => {
    voiceRef.current?.reset();
    setLiveCaption(null);
    setFlashClass('');
    setStep(0);
    setPlaying(true);
  };

  const recentCommentary = useMemo(
    () => [...snapshot.balls].reverse().slice(0, 12),
    [snapshot.balls]
  );

  const activeOverNumber =
    snapshot.currentOverBalls.length > 0
      ? snapshot.currentOverBalls[0].overNumber + 1
      : Math.floor(snapshot.legalBalls / 6) + 1;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 transition hover:text-emerald-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Real Live Matches
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            disabled={snapshot.isFinished}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
          >
            {playing && !snapshot.isFinished ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Play
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-black/40 px-3.5 py-1.5 text-xs font-bold text-slate-200 transition hover:border-emerald-400/50 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Replay
          </button>
        </div>
      </div>

      {/* Explicit DEMO MODE Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-yellow-400/35 bg-yellow-400/10 px-4 py-2.5 text-xs text-yellow-200 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <Badge variant="yellow">DEMO MODE – SIMULATED BROADCAST</Badge>
          <span>
            Separate simulated India vs England T20 feed (1 delivery every 3s). Never mixed with
            real SportScore live matches.
          </span>
        </div>
        <span className="font-mono text-[11px] text-yellow-300">
          Ball {step}/{DEMO_BALL_SCRIPT.length}
        </span>
      </div>

      {/* Broadcast Audio Control Panel */}
      <AudioControlPanel
        onEnableAudio={() => void handleEnableAudio()}
        onPreviewVoice={(lang, text) => void handlePreviewVoice(lang, text)}
        liveCaption={liveCaption}
        note="Synthesized original stadium crowd ambience, horns & stump-rattle SFX + Indian English / Hindi / Hinglish commentary. Switching language applies cleanly to upcoming deliveries."
      />

      {/* Broadcast Celebration / Wicket Alert */}
      <BroadcastAlertBanner ball={snapshot.latestBall} />

      {/* Main Broadcast Scoreboard */}
      <section
        className={`stadium-glass-hero relative overflow-hidden rounded-3xl p-6 transition-all duration-300 sm:p-8 ${flashClass}`}
      >
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-green-400/12 blur-3xl" />
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-yellow-300 to-emerald-500" />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="green">
              <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.95)] motion-safe:animate-pulse" />
              {snapshot.isFinished ? 'MATCH COMPLETE' : 'LIVE SIMULATION'}
            </Badge>
            <Badge variant="slate">T20I · 2nd Innings</Badge>
            <Badge variant="yellow">
              <Radio className="h-3 w-3" />
              Simulated Data
            </Badge>
          </div>
          <span className="font-mono text-xs text-slate-300">
            Target: <strong className="text-yellow-300">{snapshot.target}</strong>
          </span>
        </div>

        {/* Opposing Teams & Scores */}
        <div className="relative mt-6 grid gap-4 md:grid-cols-2">
          {/* India (Batting) */}
          <div className="stadium-score-well flex items-center justify-between gap-4 rounded-2xl p-5">
            <div className="flex min-w-0 items-center gap-3.5">
              <TeamLogo name="India" code="IND" size="lg" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold tracking-[0.2em] text-emerald-400 uppercase">
                  Batting
                </p>
                <p className="truncate text-xl font-black text-white sm:text-2xl">India</p>
              </div>
            </div>
            <div className="shrink-0 text-right font-mono tabular-nums">
              <p
                key={`score-${snapshot.score}-${snapshot.wickets}`}
                className="animate-score-bump text-4xl font-black tracking-tight text-white sm:text-5xl"
              >
                {snapshot.score}/{snapshot.wickets}
              </p>
              <p className="mt-0.5 text-xs font-semibold text-emerald-300">
                ({snapshot.oversText} ov · CRR {snapshot.crr})
              </p>
            </div>
          </div>

          {/* England (Bowling / 1st Innings) */}
          <div className="stadium-score-well flex items-center justify-between gap-4 rounded-2xl p-5 md:flex-row-reverse">
            <div className="flex min-w-0 items-center gap-3.5 md:flex-row-reverse">
              <TeamLogo name="England" code="ENG" size="lg" />
              <div className="min-w-0 md:text-right">
                <p className="text-[10px] font-bold tracking-[0.2em] text-slate-400 uppercase">
                  Bowling · 1st Inn
                </p>
                <p className="truncate text-xl font-black text-white sm:text-2xl">England</p>
              </div>
            </div>
            <div className="shrink-0 text-right font-mono tabular-nums md:text-left">
              <p className="text-4xl font-black tracking-tight text-slate-200 sm:text-5xl">
                185/6
              </p>
              <p className="mt-0.5 text-xs font-semibold text-slate-400">(20.0 ov · RR 9.25)</p>
            </div>
          </div>
        </div>

        {/* Status Text */}
        <p className="relative mt-5 text-center text-sm font-bold text-yellow-300 sm:text-base">
          {snapshot.statusText}
        </p>

        {/* Striker / Non-Striker / Current Bowler */}
        <div className="relative mt-5 grid gap-3 lg:grid-cols-3">
          {[
            { batter: snapshot.striker, isStriker: true },
            { batter: snapshot.nonStriker, isStriker: false },
          ].map(({ batter, isStriker }) => {
            const sr = batter.balls > 0 ? ((batter.runs / batter.balls) * 100).toFixed(1) : '0.0';
            return (
              <div
                key={batter.name}
                className="stadium-score-well flex items-center justify-between gap-3 rounded-xl px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <PlayerAvatar name={batter.name} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">
                      {batter.name}
                      {isStriker && <span className="ml-1 text-emerald-400">*</span>}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      {batter.fours}×4 · {batter.sixes}×6 · SR {sr}
                    </p>
                  </div>
                </div>
                <p className="shrink-0 font-mono text-lg font-black text-white tabular-nums">
                  {batter.runs}
                  <span className="ml-1 text-xs font-normal text-slate-400">({batter.balls})</span>
                </p>
              </div>
            );
          })}

          <div className="stadium-score-well flex items-center justify-between gap-3 rounded-xl px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <PlayerAvatar name={snapshot.currentBowler.name} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white">
                  {snapshot.currentBowler.name}
                </p>
                <p className="font-mono text-[10px] text-slate-400">
                  Bowling · ECON{' '}
                  {snapshot.currentBowler.legalBalls > 0
                    ? (
                        (snapshot.currentBowler.runs / snapshot.currentBowler.legalBalls) *
                        6
                      ).toFixed(2)
                    : '0.00'}
                </p>
              </div>
            </div>
            <p className="shrink-0 font-mono text-lg font-black text-yellow-300 tabular-nums">
              {snapshot.currentBowler.wickets}/{snapshot.currentBowler.runs}
              <span className="ml-1 text-xs font-normal text-slate-400">
                ({formatDemoOvers(snapshot.currentBowler.legalBalls)})
              </span>
            </p>
          </div>
        </div>

        {/* Horizontal Current Over Delivery Strip */}
        <div className="relative mt-5">
          <CurrentOverStrip balls={snapshot.currentOverBalls} overNumber={activeOverNumber} />
        </div>
      </section>

      {/* Match Intelligence Charts */}
      <MatchIntelligenceCharts snapshot={snapshot} />

      {/* Live Ball-by-Ball Commentary Feed */}
      <section className="stadium-glass rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-bold text-white">Live Delivery Commentary</h2>
          </div>
          <Badge variant="yellow">Simulated Demo Commentary</Badge>
        </div>

        {recentCommentary.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            Waiting for first simulated delivery...
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {recentCommentary.map((ball) => (
              <li
                key={ball.seq}
                className={`animate-ball-in flex items-start gap-3 rounded-xl border p-3 ${
                  ball.isWicket
                    ? 'border-rose-500/35 bg-rose-500/10'
                    : ball.batterRuns === 6
                    ? 'border-yellow-400/35 bg-yellow-400/10'
                    : ball.batterRuns === 4
                    ? 'border-emerald-500/35 bg-emerald-500/10'
                    : 'border-slate-800/80 bg-black/35'
                }`}
              >
                <span className="mt-0.5 w-10 shrink-0 font-mono text-xs font-bold text-slate-400 tabular-nums">
                  {ball.overNumber}.{ball.ballInOver}
                </span>
                <span
                  className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md border px-1.5 font-mono text-[11px] font-black ${
                    ball.isWicket
                      ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                      : ball.batterRuns === 6
                      ? 'border-yellow-300/60 bg-yellow-400/20 text-yellow-200'
                      : ball.batterRuns === 4
                      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900/70 text-slate-200'
                  }`}
                >
                  {ball.label}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-emerald-300">
                    {ball.bowlerName} to {ball.batterName}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-100">
                    {buildLocalizedCommentary(audioPrefs.language, {
                      type: mapDemoBallToAudioType(ball, false),
                      batterName: ball.batterName,
                      bowlerName: ball.bowlerName,
                      runs: ball.totalRuns,
                      englishFallback: ball.commentary,
                      wicketText: ball.wicketText,
                    })}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
