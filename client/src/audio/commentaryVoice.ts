import {
  CommentaryPriorityQueue,
  getEventPriority,
  type CricketAudioEventType,
} from './commentaryQueue';
import type { CommentaryLanguage } from './localizedCommentary';

export interface SpeakOptions {
  eventKey: string;
  text: string;
  type: CricketAudioEventType;
  volume: number;
  language?: CommentaryLanguage;
}

/**
 * Picks the best available SpeechSynthesisVoice matching Indian English (`en-IN`)
 * or native Indian Hindi (`hi-IN`), falling back gracefully when unavailable.
 */
export function selectBestIndianVoice(
  voices: SpeechSynthesisVoice[],
  language: CommentaryLanguage
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  if (language === 'hi-IN') {
    return (
      voices.find((v) => v.lang.toLowerCase() === 'hi-in') ??
      voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ??
      voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
      null
    );
  }

  // Prefer authentic Indian English (`en-IN`) for both `en-IN` and `hinglish` modes
  return (
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
    voices.find((v) => v.name.toLowerCase().includes('india')) ??
    voices.find((v) => v.lang.toLowerCase() === 'en-gb') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    null
  );
}

/**
 * Browser SpeechSynthesis commentary controller with:
 * - Authentic Indian English (`en-IN`), Hindi (`hi-IN`), and Hinglish voice selection
 * - Priority queue (never overlaps two commentator voices)
 * - Excitement-aware rate & pitch for SIX / FOUR / WICKET vs dot/single
 * - Voice preview support
 * - Safe fallback when SpeechSynthesis is unavailable
 */
export class CommentaryVoiceController {
  private readonly queue = new CommentaryPriorityQueue();
  private speaking = false;
  private enabled = true;
  private masterMuted = false;
  private volume = 0.85;
  private onCaption?: (text: string | null) => void;

  constructor(onCaption?: (text: string | null) => void) {
    this.onCaption = onCaption;
  }

  public isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  public applySettings(settings: {
    enabled: boolean;
    masterMuted: boolean;
    volume: number;
  }): void {
    this.enabled = settings.enabled;
    this.masterMuted = settings.masterMuted;
    this.volume = Math.max(0, Math.min(1, settings.volume));

    if (!this.enabled || this.masterMuted) {
      this.stop();
    }
  }

  public getActiveVoiceInfo(language: CommentaryLanguage): {
    voiceName: string;
    lang: string;
    isNativeIndian: boolean;
  } {
    if (!this.isSupported()) {
      return { voiceName: 'Unavailable', lang: language, isNativeIndian: false };
    }
    const voices = window.speechSynthesis.getVoices();
    const chosen = selectBestIndianVoice(voices, language);
    if (!chosen) {
      return { voiceName: 'Browser Default', lang: language === 'hi-IN' ? 'hi-IN' : 'en-IN', isNativeIndian: false };
    }
    return {
      voiceName: chosen.name,
      lang: chosen.lang,
      isNativeIndian: chosen.lang.toLowerCase().includes('-in') || chosen.lang.toLowerCase().startsWith('hi'),
    };
  }

  public preview(language: CommentaryLanguage, previewText: string): void {
    if (!this.isSupported()) return;
    window.speechSynthesis.cancel();
    this.speaking = false;
    this.queue.enqueue({
      eventKey: `preview:${language}:${Date.now()}`,
      text: previewText,
      type: 'SIX',
      priority: 'high',
      language: language === 'hi-IN' ? 'hi' : 'en',
    });
    this.processNext(language);
  }

  public enqueue(options: SpeakOptions): boolean {
    const language = options.language ?? 'en-IN';
    const priority = getEventPriority(options.type);
    const added = this.queue.enqueue({
      eventKey: options.eventKey,
      text: options.text,
      type: options.type,
      priority,
      language: language === 'hi-IN' ? 'hi' : 'en',
    });

    if (!added) return false;

    if (!this.enabled || this.masterMuted || !this.isSupported()) {
      return true;
    }

    // High-priority celebrations preempt quiet ongoing narration.
    if (priority === 'high' && this.speaking) {
      window.speechSynthesis.cancel();
      this.speaking = false;
    }

    this.processNext(language);
    return true;
  }

  public stop(): void {
    this.queue.clear();
    if (this.isSupported()) {
      window.speechSynthesis.cancel();
    }
    this.speaking = false;
    this.onCaption?.(null);
  }

  public reset(): void {
    this.stop();
    this.queue.reset();
  }

  private processNext(preferredLanguage: CommentaryLanguage): void {
    if (this.speaking || !this.enabled || this.masterMuted || !this.isSupported()) {
      return;
    }

    const next = this.queue.dequeue();
    if (!next) {
      this.onCaption?.(null);
      return;
    }

    const langMode: CommentaryLanguage =
      next.language === 'hi' ? 'hi-IN' : preferredLanguage;
    const utterance = new SpeechSynthesisUtterance(next.text);
    const voices = window.speechSynthesis.getVoices();
    const chosenVoice = selectBestIndianVoice(voices, langMode);

    if (chosenVoice) {
      utterance.voice = chosenVoice;
      utterance.lang = chosenVoice.lang;
    } else {
      utterance.lang = langMode === 'hi-IN' ? 'hi-IN' : 'en-IN';
    }

    utterance.volume = this.volume;

    // Excitement-aware delivery tuning
    if (next.type === 'WICKET' || next.type === 'SIX' || next.type === 'MATCH_WIN') {
      utterance.rate = langMode === 'hi-IN' ? 1.06 : 1.13;
      utterance.pitch = 1.1;
    } else if (next.type === 'FOUR' || next.type === 'CENTURY' || next.type === 'FIFTY') {
      utterance.rate = langMode === 'hi-IN' ? 1.03 : 1.08;
      utterance.pitch = 1.06;
    } else {
      utterance.rate = 0.98;
      utterance.pitch = 1.0;
    }

    this.speaking = true;
    this.onCaption?.(next.text);

    utterance.onend = () => {
      this.speaking = false;
      this.processNext(preferredLanguage);
    };
    utterance.onerror = () => {
      this.speaking = false;
      this.processNext(preferredLanguage);
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      this.speaking = false;
      this.onCaption?.(null);
    }
  }
}
