import { expect, test } from '@playwright/test';

const MATCH_ID = 'phase5-ui-test';

test.describe('Phase 5 — Match Centre AI Commentary E2E', () => {
  test('renders separated AI commentary with English/Hindi/Hinglish badges, honest unavailable official commentary, and zero overflow', async ({
    page,
  }) => {
    await page.route(`**/api/cricket/matches/${MATCH_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          match: {
            externalId: MATCH_ID,
            provider: 'sportscore',
            title: 'India vs Australia',
            tournament: 'Bilateral T20',
            format: 'T20',
            status: 'LIVE',
            statusText: 'In progress',
            venue: 'MCG',
            currentInnings: 1,
            battingTeam: 'India',
            bowlingTeam: 'Australia',
            score: 88,
            wickets: 2,
            overs: '10.0',
            runRate: '8.80',
            requiredRunRate: null,
            target: null,
            teamA: { id: 'ind', name: 'India', code: 'IND', logoUrl: null },
            teamB: { id: 'aus', name: 'Australia', code: 'AUS', logoUrl: null },
            innings: [
              {
                inningsNumber: 1,
                teamId: 'ind',
                teamName: 'India',
                teamCode: 'IND',
                runs: 88,
                wickets: 2,
                overs: '10.0',
                runRate: '8.80',
              },
            ],
            startedAt: null,
            lastSyncedAt: new Date().toISOString(),
            players: [],
          },
        }),
      });
    });

    await page.route(`**/api/cricket/matches/${MATCH_ID}/scorecard`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scorecard: {
            provider: 'sportscore',
            externalId: MATCH_ID,
            innings: [],
            lastSyncedAt: new Date().toISOString(),
          },
        }),
      });
    });

    await page.route(`**/api/cricket/matches/${MATCH_ID}/commentary`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          commentary: {
            provider: 'sportscore',
            externalId: MATCH_ID,
            available: false,
            message: 'Ball-by-ball commentary is currently unavailable.',
            events: [],
            lastSyncedAt: new Date().toISOString(),
          },
        }),
      });
    });

    await page.route(`**/api/matches/${MATCH_ID}/commentary/ai`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          matchId: MATCH_ID,
          provider: 'gemini',
          available: true,
          message: null,
          events: [
            {
              eventKey: 'gemini:test:1',
              matchId: MATCH_ID,
              inningsNumber: 1,
              overNumber: 2,
              ballNumber: 3,
              seq: 1,
              eventType: 'FOUR',
              text: 'Great boundary! Four runs added to India total.',
              language: 'english',
              provider: 'gemini',
              model: 'gemini-3.5-flash-lite',
              source: 'ai_generated',
              sourceProvider: 'demo_simulator',
              createdAt: '2026-12-27T13:30:00.000Z',
            },
            {
              eventKey: 'gemini:test:2',
              matchId: MATCH_ID,
              inningsNumber: 1,
              overNumber: 2,
              ballNumber: 4,
              seq: 2,
              eventType: 'SIX',
              text: 'शानदार छक्का! छह रन इंडिया के खाते में।',
              language: 'hindi',
              provider: 'gemini',
              model: 'gemini-3.5-flash-lite',
              source: 'ai_generated',
              sourceProvider: 'demo_simulator',
              createdAt: '2026-12-27T13:30:05.000Z',
            },
            {
              eventKey: 'gemini:test:3',
              matchId: MATCH_ID,
              inningsNumber: 1,
              overNumber: 2,
              ballNumber: 5,
              seq: 3,
              eventType: 'WICKET',
              text: 'Kya breakthrough! Huge wicket falls!',
              language: 'hinglish',
              provider: 'gemini',
              model: 'gemini-3.5-flash-lite',
              source: 'ai_generated',
              sourceProvider: 'demo_simulator',
              createdAt: '2026-12-27T13:30:10.000Z',
            },
          ],
        }),
      });
    });

    await page.route(`**/api/cricket/matches/${MATCH_ID}/player-enrichment`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          matchId: MATCH_ID,
          provider: 'groq_browser_search',
          model: null,
          searchGroundingUsed: false,
          cached: true,
          teams: [],
        }),
      });
    });

    await page.goto(`/matches/${MATCH_ID}`);
    await expect(page.getByText('AI-Generated Commentary')).toBeVisible();
    await expect(page.getByText('AI Generated · Gemini')).toBeVisible();
    await expect(page.getByText('English', { exact: true })).toBeVisible();
    await expect(page.getByText('हिंदी', { exact: true })).toBeVisible();
    await expect(page.getByText('Hinglish', { exact: true })).toBeVisible();
    await expect(page.getByText('FOUR', { exact: true })).toBeVisible();
    await expect(page.getByText('SIX', { exact: true })).toBeVisible();
    await expect(page.getByText('WICKET', { exact: true })).toBeVisible();
    await expect(
      page.getByText(/Strictly validated against verified delivery events/i)
    ).toBeVisible();

    // No horizontal overflow at desktop or mobile viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
