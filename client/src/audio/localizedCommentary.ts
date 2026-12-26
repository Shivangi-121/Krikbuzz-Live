import type { CricketAudioEventType } from './commentaryQueue';

export type CommentaryLanguage = 'en-IN' | 'hi-IN' | 'hinglish';

export interface LanguageOptionMeta {
  code: CommentaryLanguage;
  label: string;
  shortLabel: string;
  bcp47: string;
  previewText: string;
}

export const COMMENTARY_LANGUAGES: ReadonlyArray<LanguageOptionMeta> = [
  {
    code: 'en-IN',
    label: 'English (Indian)',
    shortLabel: 'EN-IN',
    bcp47: 'en-IN',
    previewText:
      "Welcome to Krikbuzz Live! WHAT A HIT! That's gone miles into the stands! A magnificent six!",
  },
  {
    code: 'hi-IN',
    label: 'हिंदी (भारतीय)',
    shortLabel: 'HI-IN',
    bcp47: 'hi-IN',
    previewText:
      'क्रिकबज़ लाइव में आपका स्वागत है! क्या शानदार छक्का! गेंद सीधे स्टैंड्स में गई है! कमाल का शॉट!',
  },
  {
    code: 'hinglish',
    label: 'Auto (Hindi + English)',
    shortLabel: 'HINGLISH',
    bcp47: 'en-IN',
    previewText:
      "क्या शानदार छक्का! That's gone straight into the stands! अब मुकाबला बेहद रोमांचक हो गया है!",
  },
];

export interface LocalizedBallContext {
  type: CricketAudioEventType;
  batterName: string;
  bowlerName: string;
  runs: number;
  englishFallback: string;
  wicketText?: string;
}

/**
 * Generates authentic Indian English, Devanagari Hindi, or natural Hinglish commentary
 * from a verified delivery event. Never invents facts beyond the passed event context.
 */
export function buildLocalizedCommentary(
  language: CommentaryLanguage,
  ctx: LocalizedBallContext
): string {
  if (language === 'en-IN') {
    switch (ctx.type) {
      case 'SIX':
        return `WHAT A HIT by ${ctx.batterName}! That's gone miles into the stands off ${ctx.bowlerName}! A magnificent six!`;
      case 'FOUR':
        return `Beautifully timed by ${ctx.batterName}! The fielder has no chance. FOUR RUNS!`;
      case 'WICKET':
        return `HE'S GONE! What a breakthrough! ${ctx.bowlerName} has struck! ${ctx.batterName} departs${
          ctx.wicketText ? `, ${ctx.wicketText}` : ''
        }.`;
      case 'WIDE':
        return `Wide ball from ${ctx.bowlerName}. Strays down the line under pressure.`;
      case 'NO_BALL':
        return `No ball! ${ctx.bowlerName} oversteps! Extra run and a free hit coming up!`;
      case 'MATCH_WIN':
        return `AND THAT'S THE MATCH! What a thrilling finish in this cricket broadcast!`;
      case 'DOT':
        return `Dot ball from ${ctx.bowlerName}. Solid defence by ${ctx.batterName}.`;
      case 'SINGLE':
        return `${ctx.batterName} works it into the gap for a sharp single.`;
      case 'DOUBLE':
        return `Excellent running between the wickets! ${ctx.batterName} picks up two runs.`;
      case 'TRIPLE':
        return `Superb effort in the outfield, three runs taken by ${ctx.batterName}!`;
      default:
        return ctx.englishFallback;
    }
  }

  if (language === 'hi-IN') {
    switch (ctx.type) {
      case 'SIX':
        return `क्या शानदार छक्का! ${ctx.batterName} का कमाल का शॉट! गेंद सीधे स्टैंड्स में गई है!`;
      case 'FOUR':
        return `बेहतरीन टाइमिंग! ${ctx.batterName} के बल्ले से शानदार चौका! फील्डर कुछ नहीं कर पाएंगे, चार रन!`;
      case 'WICKET':
        return `आउट हो गए! क्या शानदार गेंदबाज़ी ${ctx.bowlerName} की! ${ctx.batterName} पवेलियन लौट रहे हैं, एक और बड़ा विकेट!`;
      case 'WIDE':
        return `वाइड गेंद! ${ctx.bowlerName} दबाव में लाइन से भटके, एक अतिरिक्त रन।`;
      case 'NO_BALL':
        return `नो बॉल! ${ctx.bowlerName} का पैर लाइन से बाहर! अब अगली गेंद फ्री हिट होगी!`;
      case 'MATCH_WIN':
        return `और यह जीत! क्या रोमांचक मुकाबला रहा है आज!`;
      case 'DOT':
        return `डॉट बॉल! ${ctx.bowlerName} की सटीक गेंद, ${ctx.batterName} ने संभलकर खेला।`;
      case 'SINGLE':
        return `${ctx.batterName} ने हल्के हाथों से खेलकर एक रन चुराया।`;
      case 'DOUBLE':
        return `बेहतरीन रनिंग बिटवीन द विकेट्स! दो महत्वपूर्ण रन।`;
      case 'TRIPLE':
        return `शानदार दौड़! ${ctx.batterName} ने तीन रन पूरे किए।`;
      default:
        return ctx.englishFallback;
    }
  }

  // Hinglish — natural Indian cricket broadcast blend
  switch (ctx.type) {
    case 'SIX':
      return `क्या शानदार छक्का! ${ctx.batterName} goes massive off ${ctx.bowlerName}! Straight into the stands!`;
    case 'FOUR':
      return `बेहतरीन टाइमिंग! That races away to the boundary — four runs for ${ctx.batterName}!`;
    case 'WICKET':
      return `आउट हो गए! What a breakthrough by ${ctx.bowlerName}! ${ctx.batterName} is walking back!`;
    case 'WIDE':
      return `वाइड गेंद! Pressure clearly showing on ${ctx.bowlerName}. Extra run added.`;
    case 'NO_BALL':
      return `नो बॉल! Overstepped by ${ctx.bowlerName}! Get ready — free hit coming up!`;
    case 'MATCH_WIN':
      return `अब मुकाबला खत्म! What an unforgettable finish! शानदार जीत!`;
    case 'DOT':
      return `Dot ball! ${ctx.bowlerName} keeps it tight, कोई रन नहीं।`;
    case 'SINGLE':
      return `${ctx.batterName} rotates the strike — आसान एक रन।`;
    case 'DOUBLE':
      return `Fast running! दो शानदार रन added to the total!`;
    case 'TRIPLE':
      return `Great hustle! तीन रन taken cleanly!`;
    default:
      return ctx.englishFallback;
  }
}
