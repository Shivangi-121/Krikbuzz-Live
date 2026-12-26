import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLocalizedCommentary } from './localizedCommentary';
import { selectBestIndianVoice } from './commentaryVoice';

describe('buildLocalizedCommentary', () => {
  it('generates energetic Indian English commentary with player names', () => {
    const six = buildLocalizedCommentary('en-IN', {
      type: 'SIX',
      batterName: 'Rohit Sharma',
      bowlerName: 'Jofra Archer',
      runs: 6,
      englishFallback: 'fallback',
    });
    assert.ok(six.includes('Rohit Sharma'));
    assert.ok(six.includes('Jofra Archer'));
    assert.ok(six.toLowerCase().includes('six'));
  });

  it('generates authentic Devanagari Hindi commentary for SIX, FOUR, and WICKET', () => {
    const six = buildLocalizedCommentary('hi-IN', {
      type: 'SIX',
      batterName: 'Hardik Pandya',
      bowlerName: 'Mark Wood',
      runs: 6,
      englishFallback: 'fallback',
    });
    assert.ok(six.includes('छक्का'));
    assert.ok(six.includes('Hardik Pandya'));

    const wicket = buildLocalizedCommentary('hi-IN', {
      type: 'WICKET',
      batterName: 'Rohit Sharma',
      bowlerName: 'Jofra Archer',
      runs: 0,
      englishFallback: 'fallback',
    });
    assert.ok(wicket.includes('विकेट'));
    assert.ok(wicket.includes('Jofra Archer'));
  });

  it('generates natural Hinglish blending Hindi and English', () => {
    const six = buildLocalizedCommentary('hinglish', {
      type: 'SIX',
      batterName: 'Suryakumar Yadav',
      bowlerName: 'Adil Rashid',
      runs: 6,
      englishFallback: 'fallback',
    });
    assert.ok(six.includes('छक्का'));
    assert.ok(six.includes('stands'));
    assert.ok(six.includes('Suryakumar Yadav'));
  });
});

describe('selectBestIndianVoice', () => {
  const mockVoices = [
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Google UK English Male', lang: 'en-GB' },
    { name: 'Microsoft Neerja Online (Natural)', lang: 'en-IN' },
    { name: 'Microsoft Swara Online (Natural)', lang: 'hi-IN' },
  ] as SpeechSynthesisVoice[];

  it('prefers genuine en-IN voice for Indian English and Hinglish', () => {
    assert.equal(selectBestIndianVoice(mockVoices, 'en-IN')?.lang, 'en-IN');
    assert.equal(selectBestIndianVoice(mockVoices, 'hinglish')?.lang, 'en-IN');
  });

  it('prefers genuine hi-IN voice for Hindi', () => {
    assert.equal(selectBestIndianVoice(mockVoices, 'hi-IN')?.lang, 'hi-IN');
  });

  it('falls back gracefully when no Indian voice is installed', () => {
    const usOnly = [{ name: 'English US', lang: 'en-US' }] as SpeechSynthesisVoice[];
    assert.equal(selectBestIndianVoice(usOnly, 'en-IN')?.lang, 'en-US');
    assert.equal(selectBestIndianVoice([], 'hi-IN'), null);
  });
});
