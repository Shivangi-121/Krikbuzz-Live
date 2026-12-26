import { expect, test, type Page } from '@playwright/test';

const RUN_ID = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const USER_A = {
  name: 'E2E Fan Alpha',
  email: `alpha-${RUN_ID}@e2e.krikbuzz.dev`,
  password: 'StrongPassword123!',
};
const USER_B = {
  name: 'E2E Fan Beta',
  email: `beta-${RUN_ID}@e2e.krikbuzz.dev`,
  password: 'StrongPassword123!',
};

async function openSignIn(page: Page) {
  const desktopBtn = page.locator('header button:has-text("Sign In")').first();
  if (await desktopBtn.isVisible()) {
    await desktopBtn.click();
    return;
  }
  await page.getByRole('button', { name: /open navigation menu/i }).click();
  await page.getByRole('button', { name: /sign in/i }).last().click();
}

async function signupViaModal(page: Page, user: { name: string; email: string; password: string }) {
  await openSignIn(page);
  await page.getByRole('button', { name: /sign up/i }).click();
  await page.locator('#auth-name').fill(user.name);
  await page.locator('#auth-email').fill(user.email);
  await page.locator('#auth-password').fill(user.password);
  await page.locator('[role="dialog"] button[type="submit"]').click();
  await expect(page.locator('[role="dialog"]')).toBeHidden({ timeout: 10_000 });
}

test.describe('Krikbuzz Live — Real Browser E2E Verification', () => {
  test('full auth, session persistence, logout, invalid login, and duplicate signup', async ({
    page,
  }) => {
    const tokenInUrlViolations: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (/token=|jwt=|bearer=/i.test(url)) {
        tokenInUrlViolations.push(url);
      }
    });

    await page.goto('/');
    await expect(page.getByText(/KRIKBUZZ/i).first()).toBeVisible();

    // Sign up User A
    await signupViaModal(page, USER_A);
    await expect(page.locator('header')).toContainText(USER_A.name);

    // Refresh -> session restored from localStorage
    await page.reload();
    await expect(page.locator('header')).toContainText(USER_A.name);

    // Logout -> clears localStorage session
    const logoutBtn = page.getByRole('button', { name: /log out/i }).first();
    if (await logoutBtn.isVisible()) {
      await logoutBtn.click();
    } else {
      await page.getByRole('button', { name: /open navigation menu/i }).click();
      await page.getByRole('button', { name: /log out/i }).click();
    }

    const stored = await page.evaluate(() => window.localStorage.getItem('krikbuzz_auth_session'));
    expect(stored).toBeNull();

    // Invalid login -> 401 message shown
    await openSignIn(page);
    await page.locator('#auth-email').fill(USER_A.email);
    await page.locator('#auth-password').fill('WrongPassword999');
    await page.locator('[role="dialog"] button[type="submit"]').click();
    await expect(page.locator('[role="dialog"] [role="alert"]')).toContainText(/invalid/i);

    // Duplicate signup -> 409 message shown
    await page.getByRole('button', { name: /sign up/i }).click();
    await page.locator('#auth-name').fill('Dup User');
    await page.locator('#auth-email').fill(USER_A.email);
    await page.locator('#auth-password').fill(USER_A.password);
    await page.locator('[role="dialog"] button[type="submit"]').click();
    await expect(page.locator('[role="dialog"] [role="alert"]')).toContainText(/already exists/i);

    expect(tokenInUrlViolations).toEqual([]);
  });

  test('prediction submission, duplicate rejection, and real leaderboard persistence', async ({
    page,
  }) => {
    const uniqueEmail = `pred-${RUN_ID}-${test.info().project.name}@e2e.krikbuzz.dev`;
    const predUser = {
      name: `Pred-${RUN_ID.slice(-6)}-${test.info().project.name.slice(0, 3)}`,
      email: uniqueEmail,
      password: 'StrongPassword123!',
    };
    const authHeadersSeen: string[] = [];

    page.on('request', (req) => {
      if (req.url().includes('/predictions') && req.method() === 'POST') {
        const auth = req.headers()['authorization'];
        if (auth) authHeadersSeen.push(auth);
      }
    });

    await page.goto('/leaderboard');
    await signupViaModal(page, predUser);

    // Wait for match selector to populate from real /api/matches
    const selector = page.locator('#match-selector');
    await expect(selector).toBeEnabled();
    await expect(selector.locator('option')).not.toHaveCount(0);

    // Choose a guaranteed unlocked future over (49)
    const overInput = page.locator('#pred-over');
    await overInput.fill('49');
    await page.getByRole('button', { name: /11\+ runs/i }).click();
    await page.getByRole('button', { name: /lock prediction/i }).click();

    await expect(page.getByText(/Locked in!/i)).toBeVisible();
    expect(authHeadersSeen.length).toBeGreaterThan(0);
    expect(authHeadersSeen[0].startsWith('Bearer ')).toBe(true);

    // Submit duplicate prediction for same over -> 409 alert
    await page.getByRole('button', { name: /lock prediction/i }).click();
    await expect(page.locator('[role="alert"]')).toContainText(/duplicate|already predicted/i);

    // Reload -> leaderboard reflects real persisted PostgreSQL entry
    await page.reload();
    await expect(page.locator('table').getByText(predUser.name)).toBeVisible();
  });

  test('Fan Zone real-time chat across two browser contexts and moderation rejection (422)', async ({
    browser,
    page,
  }) => {
    const proj = test.info().project.name;
    const chatUserA = {
      name: `ChatA ${proj}`,
      email: `chata-${RUN_ID}-${proj}@e2e.krikbuzz.dev`,
      password: 'StrongPassword123!',
    };
    const chatUserB = {
      name: `ChatB ${proj}`,
      email: `chatb-${RUN_ID}-${proj}@e2e.krikbuzz.dev`,
      password: 'StrongPassword123!',
    };

    // Context A
    await page.goto('/fan-zone');
    await expect(page.getByText(/Sign in to join the conversation/i)).toBeVisible();
    await signupViaModal(page, chatUserA);

    const inputA = page.getByPlaceholder(/Share your thoughts/i);
    await expect(inputA).toBeVisible();
    const msgA = `Clean cheer from A ${RUN_ID} ${proj}`;
    await inputA.fill(msgA);
    await page.getByRole('button', { name: /send/i }).click();
    await expect(page.getByText(msgA)).toBeVisible();

    // Context B (separate browser context -> real cross-client Socket.IO delivery)
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    try {
      await pageB.goto('/fan-zone');
      await signupViaModal(pageB, chatUserB);
      const inputB = pageB.getByPlaceholder(/Share your thoughts/i);
      await expect(inputB).toBeVisible();
      await expect(pageB.getByText(msgA)).toBeVisible();

      const msgB = `Reply from B ${RUN_ID} ${proj}`;
      await inputB.fill(msgB);
      await pageB.getByRole('button', { name: /send/i }).click();
      await expect(pageB.getByText(msgB)).toBeVisible();

      // Context A MUST receive Context B's message via real Socket.IO!
      await expect(page.getByText(msgB)).toBeVisible({ timeout: 10_000 });
    } finally {
      await contextB.close();
    }

    // Moderation rejection (HTTP 422)
    await inputA.fill('you are a fucking bastard');
    await page.getByRole('button', { name: /send/i }).click();
    await expect(page.locator('[role="alert"]')).toContainText(/moderation|blocked/i);
    await expect(page.getByText('you are a fucking bastard')).toHaveCount(0);
  });

  test('Ask the Match page loads cleanly and has no horizontal overflow across routes', async ({
    page,
  }) => {
    const routes = ['/', '/leaderboard', '/fan-zone', '/ask-the-match'];
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `Horizontal overflow on ${route}`).toBeLessThanOrEqual(4);
    }

    // Ask the Match form renders cleanly with example prompts
    await expect(page.getByRole('heading', { name: /Ask the Match/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Who is currently dominating/i })).toBeVisible();
  });
});
